import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  AiMemoryMode,
  AiToolPermission,
  ConversationPriority,
  Prisma,
} from '../../../../generated/prisma/client';
import { TenantPrismaService } from '../../../common/prisma/tenant-prisma.service';
import { destinatariosDaConversa } from '../../conversations/destinatarios-da-conversa';
import { InboxSettingsService } from '../../inbox-settings/inbox-settings.service';
import { QueuesService } from '../../queues/queues.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { CollectionService } from '../../collection/collection.service';
import { RoutingService } from '../../routing/routing.service';
import { DinooService, type PedidoDinoo } from '../../dinoo/dinoo.service';
import type {
  AiToolCallResult,
  AiToolDeclaration,
} from '../providers/ai-provider.interface';

interface ToolExecutionContext {
  conversationId: string;
}

interface BuiltInTool {
  key: string;
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
  execute: (
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ) => Promise<unknown>;
}

export interface ConfiguredTool {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  permission: AiToolPermission;
}

const conversationInclude = {
  customer: true,
  assignedUser: { select: { id: true, name: true, email: true, avatar: true } },
  queue: true,
} as const;

/**
 * Normaliza um Json vindo do banco (ou um argumento solto da IA) num mapa
 * plano de texto->texto, descartando o que não for escalar. Evita que a IA
 * enfie objetos aninhados na memória do cliente e quebre a exibição.
 */
const PRIORITIES = new Set(['LOW', 'NORMAL', 'HIGH', 'URGENT']);

/** O modelo às vezes devolve algo fora do enum; nesse caso vale o padrão. */
function normalizePriority(value: unknown): ConversationPriority {
  const candidate = String(value ?? '').toUpperCase();
  return PRIORITIES.has(candidate)
    ? (candidate as ConversationPriority)
    : 'NORMAL';
}

function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === null || entry === undefined) continue;
    if (typeof entry === 'object') continue;
    result[key] = String(entry);
  }
  return result;
}

/**
 * Catálogo de ferramentas nativas + execução com permissão. O catálogo em
 * si (quais ferramentas existem, o que cada uma faz) é código — só o
 * enabled/permission de cada uma é configurável por tenant (ver AiTool no
 * schema). Ferramentas customizadas via HTTP (Fase 5b) vão entrar aqui como
 * um segundo tipo de entrada no mesmo catálogo.
 */
@Injectable()
export class AiToolsService {
  constructor(
    private readonly prisma: TenantPrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly queues: QueuesService,
    private readonly routing: RoutingService,
    private readonly collection: CollectionService,
    private readonly inboxSettings: InboxSettingsService,
    private readonly dinoo: DinooService,
  ) {}

  /** `emitToTenant`, mas só pra quem pode ver ESTA conversa (ver ConversationsService.emitirParaConversa). */
  private async emitirParaConversa(
    conversation: { queueId: string | null; assignedUserId: string | null },
    event: string,
    payload: unknown,
  ) {
    const settings = await this.inboxSettings.get();
    const destinatarios = await destinatariosDaConversa(
      this.prisma,
      conversation,
      settings.queueVisibility,
    );
    this.realtime.emitToUsers(destinatarios, event, payload);
  }

  /** Telefone do cliente da conversa: quem pede é quem está falando. */
  private async telefoneDaConversa(
    conversationId: string,
  ): Promise<{ phone: string; name: string }> {
    const c = await this.prisma.db.conversation.findFirst({
      where: { id: conversationId },
      include: { customer: true },
    });
    if (!c?.customer?.phone)
      throw new Error('Conversa sem telefone do cliente.');
    return { phone: c.customer.phone, name: c.customer.name ?? '' };
  }

  /**
   * O último 📍 que o cliente mandou nesta conversa, nas últimas 3 horas.
   * Com ele a entrega vai para a porta certa (e a taxa por distância sai
   * exata); sem ele, a loja localiza pelo endereço escrito.
   */
  private async localizacaoDoCliente(
    conversationId: string,
  ): Promise<{ lat: number; lng: number } | undefined> {
    const m = await this.prisma.db.message.findFirst({
      where: {
        conversationId,
        senderType: 'CUSTOMER',
        messageType: 'LOCATION',
        createdAt: { gte: new Date(Date.now() - 3 * 3_600_000) },
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    const meta = (m?.metadata ?? null) as {
      latitude?: unknown;
      longitude?: unknown;
    } | null;
    const lat = Number(meta?.latitude);
    const lng = Number(meta?.longitude);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      (lat === 0 && lng === 0)
    )
      return undefined;
    return { lat, lng };
  }

  private readonly registry: BuiltInTool[] = [
    {
      key: 'searchCustomer',
      name: 'Buscar cliente',
      description:
        'Busca clientes já cadastrados pelo telefone ou nome. Use quando precisar confirmar ou encontrar dados de um cliente existente.',
      parametersSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Telefone ou nome (ou parte do nome) do cliente',
          },
        },
        required: ['query'],
      },
      execute: async (args) => {
        const query = String(args.query ?? '').trim();
        if (!query) {
          return [];
        }
        const customers = await this.prisma.db.customer.findMany({
          where: {
            OR: [
              { phone: { contains: query } },
              { name: { contains: query, mode: 'insensitive' } },
            ],
          },
          take: 5,
        });
        return customers.map((customer) => ({
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
        }));
      },
    },
    {
      key: 'createTask',
      name: 'Criar tarefa',
      description:
        'Cria uma tarefa de acompanhamento pra equipe humana resolver depois. Use quando identificar algo que precisa de ação humana, mas que não impede o atendimento de continuar agora.',
      parametersSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Título curto da tarefa' },
          description: {
            type: 'string',
            description: 'Detalhes adicionais, se houver',
          },
        },
        required: ['title'],
      },
      execute: async (args, ctx) => {
        const task = await this.prisma.db.task.create({
          data: {
            tenantId: this.prisma.tenantId,
            conversationId: ctx.conversationId,
            title: String(args.title ?? '').slice(0, 200),
            description: args.description ? String(args.description) : null,
            createdByAi: true,
          },
        });
        return { taskId: task.id, status: 'created' };
      },
    },
    {
      key: 'transferToQueue',
      name: 'Transferir atendimento',
      description:
        'Transfere a conversa pra um humano assumir. Se souber qual área é mais apropriada, informe queueKey; se não tiver certeza ou não houver fila específica, deixe queueKey vazio. Use quando o cliente pedir claramente por uma pessoa, ou o assunto for sensível/complexo demais pra você decidir sozinha.',
      parametersSchema: {
        type: 'object',
        properties: {
          queueKey: {
            type: 'string',
            description:
              'Chave da fila mais apropriada pra este assunto, se houver uma',
          },
          reason: {
            type: 'string',
            description: 'Motivo curto da transferência',
          },
          summary: {
            type: 'string',
            description:
              'Resumo do que o cliente precisa, pra quem for atender não perder contexto',
          },
          collectedData: {
            type: 'object',
            description:
              'Dados relevantes já coletados do cliente durante a conversa, como pares chave-valor (ex: {"idade": "58", "cidade": "São Paulo"})',
            additionalProperties: { type: 'string' },
          },
          priority: {
            type: 'string',
            enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'],
            description:
              'Urgência do caso. URGENT só pra risco real (prazo vencendo hoje, emergência, cliente muito irritado); HIGH pra o que não pode esperar o dia seguinte; NORMAL no resto.',
          },
        },
        required: ['reason', 'summary'],
      },
      execute: async (args, ctx) => {
        // Barreira de coleta: se a empresa exige dados e eles não estão
        // gravados, a transferência não acontece. Devolver a lista do que
        // falta (em vez de só recusar) faz a IA voltar e perguntar.
        const missing = await this.collection.missingRequired(
          ctx.conversationId,
        );
        if (missing.length > 0) {
          return {
            status: 'blocked',
            error: `Antes de transferir, colete e registre com collectCustomerData: ${missing.join(', ')}.`,
            missing,
          };
        }

        const reason = String(args.reason ?? 'não informado');
        const summary = String(args.summary ?? '');

        const priority = normalizePriority(args.priority);
        // A regra de direcionamento tem precedência sobre a fila escolhida
        // pela IA: ela é a decisão explícita do dono sobre quem atende o
        // quê, então vence o palpite do modelo.
        const routed = await this.routing.resolveTarget(
          args.ruleKey ? String(args.ruleKey).trim() : null,
          priority,
        );

        const queueKeyArg = args.queueKey ? String(args.queueKey).trim() : null;
        const fallbackQueue =
          !routed && queueKeyArg
            ? await this.queues.findByKey(queueKeyArg)
            : null;

        const queue = routed
          ? routed.queueId
            ? await this.queues.findById(routed.queueId)
            : null
          : fallbackQueue;

        /**
         * Setor não é pessoa.
         *
         * Quando a IA escolhe uma FILA (sem regra do dono por trás), ela
         * está dizendo "isto é do Jurídico" — não "isto é da Ana do
         * Jurídico". Antes, esse caminho ainda rodava o rodízio da fila e
         * carimbava um responsável: o cliente pedia "quero falar com um
         * advogado" e a conversa aparecia com o nome de alguém que nunca
         * foi consultado, escolhido por ordem alfabética de entrada na
         * fila.
         *
         * É também o que o botão "encaminhar pro setor" do painel já fazia
         * (ver ConversationsService.transferToQueue): fica sem dono, em
         * WAITING_AGENT, e quem estiver livre pega. Os dois caminhos
         * levavam ao mesmo lugar por estradas diferentes, e só um deles
         * estava certo.
         *
         * O rodízio continua valendo quando é uma REGRA que aponta pra
         * fila — ali o dono configurou "este assunto vai pra este setor" e
         * a distribuição é escolha dele, não palpite do modelo.
         */
        const assignedUserId = routed ? routed.assignedUserId : null;
        const collectedData =
          args.collectedData && typeof args.collectedData === 'object'
            ? (args.collectedData as Prisma.InputJsonValue)
            : undefined;

        await this.prisma.db.message.create({
          data: {
            tenantId: this.prisma.tenantId,
            conversationId: ctx.conversationId,
            senderType: 'SYSTEM',
            // A nota diz o que de fato acontece a seguir: sem isso, "IA
            // transferiu para a fila Jurídico" ao lado de um responsável
            // carimbado deixava quem lia sem saber se já tinha dono.
            content: assignedUserId
              ? `IA direcionou pela regra "${routed?.ruleName ?? 'automática'}": ${reason}. Aguardando aceite.`
              : queue
                ? `IA encaminhou para o setor "${queue.name}": ${reason}. Aguardando alguém do setor assumir.`
                : `IA solicitou atendimento humano: ${reason}`,
          },
        });

        const conversation = await this.prisma.db.conversation.update({
          where: { id: ctx.conversationId },
          data: {
            aiMode: 'HUMAN_ACTIVE',
            status: 'WAITING_AGENT',
            priority,
            queueId: queue?.id,
            /**
             * Nomear pessoa é INDICAÇÃO, nunca decisão.
             *
             * `assignmentAccepted` ficava no padrão do banco (verdadeiro),
             * então quem a máquina escolhia virava responsável sem nunca
             * ter concordado — e sem os botões de aceitar/recusar
             * aparecerem, porque pra tela o caso já estava aceito. É a
             * mesma regra que as travas automáticas já seguiam (ver
             * aplicarTravasDaIa); aqui ela tinha ficado de fora.
             *
             * Sem ninguém nomeado não há nada a aceitar: a conversa fica
             * do setor, e o "aceito" é verdadeiro por vacuidade.
             */
            assignedUserId: assignedUserId ?? null,
            assignmentAccepted: !assignedUserId,
            escalationReason: reason,
            escalationSummary: summary,
            collectedData,
          },
          include: conversationInclude,
        });

        await this.emitirParaConversa(
          conversation,
          'conversation.updated',
          conversation,
        );

        return {
          status: 'transferred',
          queue: queue?.name ?? null,
          rule: routed?.ruleName ?? null,
          priority,
          assigned: Boolean(assignedUserId),
        };
      },
    },
    {
      key: 'resolveConversation',
      name: 'Encerrar atendimento',
      description:
        'Marca o atendimento como resolvido. Use SÓ quando o assunto do cliente foi de fato respondido e ele não pediu mais nada — uma despedida ("obrigado", "ok", "era só isso") é o sinal típico. Quando for se despedir, encerre na MESMA resposta: não espere o cliente confirmar. Nunca use se prometeu que alguém entraria em contato, se transferiu a conversa, ou se ficou alguma pergunta em aberto: encerrar nesses casos tira o caso da fila e ninguém volta nele.',
      parametersSchema: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Resumo curto do que foi resolvido, pro histórico',
          },
        },
        required: ['reason'],
      },
      execute: async (args, ctx) => {
        const reason =
          String(args.reason ?? '').trim() || 'Atendimento concluído.';

        // Conversa que espera atendente não se encerra por aqui. É o caso
        // de a IA ter transferido e, no mesmo fôlego, se despedir: o
        // cliente sai satisfeito, mas alguém da equipe ainda precisa
        // assumir — e encerrar a tiraria da fila.
        const atual = await this.prisma.db.conversation.findFirst({
          where: { id: ctx.conversationId },
          select: { status: true, assignedUserId: true },
        });
        if (atual?.status === 'WAITING_AGENT' || atual?.assignedUserId) {
          return {
            status: 'blocked',
            error:
              'Esta conversa está com a equipe. Não encerre — quem assumir é que decide isso.',
          };
        }

        await this.prisma.db.message.create({
          data: {
            tenantId: this.prisma.tenantId,
            conversationId: ctx.conversationId,
            senderType: 'SYSTEM',
            content: `IA encerrou o atendimento: ${reason}`,
          },
        });

        const conversation = await this.prisma.db.conversation.update({
          where: { id: ctx.conversationId },
          data: { status: 'RESOLVED', waitingSince: null },
          include: conversationInclude,
        });

        await this.emitirParaConversa(
          conversation,
          'conversation.updated',
          conversation,
        );

        return { status: 'resolved' };
      },
    },
    {
      key: 'rememberCustomerInfo',
      name: 'Lembrar dados do cliente',
      description:
        'Guarda informações do cliente pra lembrar nas próximas conversas. Use quando o cliente contar algo sobre ele que vá ajudar a atender melhor depois. Nunca guarde senha, cartão, ou dado que o cliente pediu pra não registrar.',
      parametersSchema: {
        type: 'object',
        properties: {
          info: {
            type: 'object',
            description:
              'Pares chave-valor do que vale lembrar (ex: {"profissão": "advogado", "prefere ser chamado de": "Dr. Silva"})',
            additionalProperties: { type: 'string' },
          },
        },
        required: ['info'],
      },
      execute: async (args, ctx) => {
        const info = toStringRecord(args.info);
        if (Object.keys(info).length === 0) {
          return { status: 'nothing_to_save' };
        }

        const conversation = await this.prisma.db.conversation.findFirst({
          where: { id: ctx.conversationId },
          include: { customer: true },
        });
        if (!conversation) {
          throw new NotFoundException('Conversa não encontrada.');
        }

        // Mescla com o que já sabia em vez de sobrescrever: cada conversa
        // acrescenta ao histórico do cliente, não recomeça do zero.
        const current = toStringRecord(conversation.customer.metadata);
        const merged = { ...current, ...info };

        await this.prisma.db.customer.update({
          where: { id: conversation.customerId },
          data: { metadata: merged as Prisma.InputJsonValue },
        });

        return { status: 'saved', remembered: Object.keys(info) };
      },
    },
    {
      key: 'collectCustomerData',
      name: 'Coletar dados do cliente',
      description:
        'Registra os dados que a empresa exige coletar. Chame assim que o cliente informar cada dado — não espere juntar tudo pro final. A resposta diz o que ainda falta.',
      parametersSchema: {
        type: 'object',
        properties: {
          values: {
            type: 'object',
            description: 'Pares chave-valor com os dados coletados',
            additionalProperties: { type: 'string' },
          },
        },
        required: ['values'],
      },
      execute: async (args, ctx) => {
        const values = toStringRecord(args.values);
        if (Object.keys(values).length === 0) {
          return { status: 'nothing_to_save' };
        }
        return this.collection.save(ctx.conversationId, values);
      },
    },
    // ── Dinoo: pedidos do restaurante. Só aparecem com a integração ligada.
    {
      key: 'dinooLoja',
      name: 'Dinoo: dados da loja',
      description:
        'Horário de funcionamento, se a loja está aberta agora, bairros atendidos com a taxa, pedido mínimo, formas de pagamento e o link do cardápio online. Use para responder dúvidas sobre a loja e antes de fechar um pedido.',
      parametersSchema: { type: 'object', properties: {} },
      execute: async () => this.dinoo.loja(),
    },
    {
      key: 'dinooCardapio',
      name: 'Dinoo: cardápio',
      description:
        'Cardápio do que está à venda AGORA (o que esgotou já não vem), com id, preço e adicionais. Use quando o cliente pedir o cardápio, perguntar de um produto ou preço, e SEMPRE antes de montar um pedido (os ids vêm daqui). Ao mandar o cardápio, liste por categoria, com nome e preço, de forma curta, e mande também o link (menuUrl).',
      parametersSchema: { type: 'object', properties: {} },
      execute: async () => this.dinoo.cardapio(),
    },
    {
      key: 'dinooTaxaEntrega',
      name: 'Dinoo: taxa de entrega',
      description:
        'Calcula a taxa e o tempo de entrega para o endereço do cliente. Basta o bairro (com rua e número fica mais preciso); cidade e UF, se o cliente não disser, são as da loja; CEP não precisa. Se o endereço não for achado, peça para o cliente mandar a localização (📍 no WhatsApp) e chame de novo: a localização mandada na conversa é usada sozinha.',
      parametersSchema: {
        type: 'object',
        properties: {
          bairro: { type: 'string' },
          rua: { type: 'string' },
          numero: { type: 'string' },
          cidade: { type: 'string' },
          uf: { type: 'string', description: 'Sigla do estado, ex.: ES' },
          cep: { type: 'string' },
        },
        required: ['bairro'],
      },
      execute: async (args, ctx) =>
        this.dinoo.taxaDeEntrega(
          {
            neighborhood: String(args.bairro ?? ''),
            street: String(args.rua ?? ''),
            number: String(args.numero ?? ''),
            city: String(args.cidade ?? ''),
            state: String(args.uf ?? ''),
            zipCode: String(args.cep ?? ''),
          },
          await this.localizacaoDoCliente(ctx.conversationId),
        ),
    },
    {
      key: 'dinooFazerPedido',
      name: 'Dinoo: fazer pedido',
      description:
        'Registra o pedido na loja. ANTES de chamar: (1) consulte o cardápio para ter os ids; (2) para entrega, chame antes "Dinoo: dados do cliente": se ele já tiver endereço, pergunte se é para entregar no mesmo (diga rua e número) em vez de pedir tudo de novo; endereço novo precisa de rua, número (ou S/N) e bairro, mais complemento e ponto de referência se houver; cidade e UF só se for outra cidade; NÃO peça CEP. Se o endereço for novo (ou o salvo estiver com temLocalizacao=false), peça com gentileza que ele mande a localização (📍 no WhatsApp) para o entregador achar fácil; se ele não puder, siga sem. Calcule a taxa; (3) mostre ao cliente o resumo com itens, adicionais, taxa, total e forma de pagamento e peça a confirmação. Só chame depois do "sim" do cliente. Depois de criado, mande o código e o link de acompanhamento; se vier `codigoEntrega`, diga ao cliente que ele informa esse código ao entregador na hora de receber. Pagamento em dinheiro: pergunte se precisa de troco e passe `trocoPara`. Se o cliente quiser para mais tarde (ou a loja estiver fechada e aceitar agendamento), passe `agendarPara` e confirme o dia e a hora com ele.',
      parametersSchema: {
        type: 'object',
        properties: {
          tipo: {
            type: 'string',
            enum: ['DELIVERY', 'PICKUP'],
            description: 'DELIVERY = entrega, PICKUP = retirada na loja',
          },
          nome: {
            type: 'string',
            description:
              'Nome do cliente. Se "Dinoo: dados do cliente" trouxe o nome, use-o; senão pergunte.',
          },
          itens: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                produtoId: {
                  type: 'string',
                  description: 'id do produto, do cardápio',
                },
                quantidade: { type: 'integer' },
                observacao: { type: 'string' },
                adicionais: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'ids das opções de adicionais',
                },
              },
              required: ['produtoId', 'quantidade'],
            },
          },
          endereco: {
            type: 'object',
            properties: {
              rua: { type: 'string' },
              numero: { type: 'string' },
              complemento: { type: 'string' },
              bairro: { type: 'string' },
              cidade: { type: 'string' },
              uf: { type: 'string' },
              cep: { type: 'string' },
              referencia: { type: 'string' },
            },
          },
          pagamento: {
            type: 'string',
            description:
              'Forma de pagamento aceita pela loja, ex.: Pix, Dinheiro, Cartão de crédito',
          },
          trocoPara: {
            type: 'number',
            description:
              'Só em dinheiro: com quanto o cliente vai pagar, em reais (ex.: 100). Pergunte se precisa de troco.',
          },
          observacao: {
            type: 'string',
            description: 'Outra observação do pedido',
          },
          agendarPara: {
            type: 'string',
            description:
              'Só para pedido agendado: dia e hora no relógio da loja, no formato AAAA-MM-DD HH:MM (ex.: 2026-12-13 20:30). Sem isso o pedido é para agora.',
          },
        },
        required: ['tipo', 'itens', 'pagamento'],
      },
      execute: async (args, ctx) => {
        const cliente = await this.telefoneDaConversa(ctx.conversationId);
        const itens = Array.isArray(args.itens)
          ? (args.itens as Record<string, unknown>[])
          : [];
        const e = (args.endereco ?? {}) as Record<string, unknown>;
        const tipo = args.tipo === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
        const pedido: PedidoDinoo = {
          type: tipo,
          customer: {
            name: String(args.nome || cliente.name || 'Cliente'),
            phone: cliente.phone,
          },
          items: itens.map((i) => ({
            productId: String(i.produtoId ?? ''),
            quantity: Math.max(1, Number(i.quantidade) || 1),
            ...(i.observacao ? { notes: String(i.observacao) } : {}),
            ...(Array.isArray(i.adicionais) && i.adicionais.length
              ? { additionalIds: (i.adicionais as unknown[]).map(String) }
              : {}),
          })),
          ...(tipo === 'DELIVERY'
            ? {
                address: {
                  street: String(e.rua ?? ''),
                  number: String(e.numero ?? ''),
                  complement: e.complemento ? String(e.complemento) : undefined,
                  neighborhood: String(e.bairro ?? ''),
                  city: String(e.cidade ?? ''),
                  state: String(e.uf ?? ''),
                  zipCode: String(e.cep ?? '').replace(/\D/g, ''),
                  reference: e.referencia ? String(e.referencia) : undefined,
                },
              }
            : {}),
          payment: String(args.pagamento ?? ''),
          ...(Number(args.trocoPara) > 0
            ? { changeForCents: Math.round(Number(args.trocoPara) * 100) }
            : {}),
          ...(args.observacao ? { notes: String(args.observacao) } : {}),
          ...(typeof args.agendarPara === 'string' && args.agendarPara.trim()
            ? { scheduledLocal: args.agendarPara.trim().replace('T', ' ') }
            : {}),
        };
        if (tipo === 'DELIVERY') {
          const local = await this.localizacaoDoCliente(ctx.conversationId);
          if (local) pedido.location = local;
        }
        return this.dinoo.fazerPedido(pedido);
      },
    },
    {
      key: 'dinooCliente',
      name: 'Dinoo: dados do cliente',
      description:
        'Nome e endereços que o cliente desta conversa já usou na loja (temLocalizacao diz se o ponto no mapa já está marcado). Use no começo de um pedido de entrega para oferecer o mesmo endereço e não perguntar o nome de novo.',
      parametersSchema: { type: 'object', properties: {} },
      execute: async (_args, ctx) => {
        const cliente = await this.telefoneDaConversa(ctx.conversationId);
        return this.dinoo.clienteDoTelefone(cliente.phone);
      },
    },
    {
      key: 'dinooMeusPedidos',
      name: 'Dinoo: consultar pedidos',
      description:
        'Pedidos recentes do cliente desta conversa, com status e link de acompanhamento. Use quando ele perguntar "cadê meu pedido", "já saiu?" ou quiser o link do rastreio.',
      parametersSchema: { type: 'object', properties: {} },
      execute: async (_args, ctx) => {
        const cliente = await this.telefoneDaConversa(ctx.conversationId);
        return this.dinoo.pedidosDoTelefone(cliente.phone);
      },
    },
  ];

  /** NONE desliga a memória por completo — nem declarada pra IA ela é. */
  private async memoryMode(): Promise<AiMemoryMode> {
    const settings = await this.prisma.db.aiSettings.findFirst({
      select: { memoryMode: true },
    });
    return settings?.memoryMode ?? 'IMPORTANT_ONLY';
  }

  private findInRegistry(key: string): BuiltInTool {
    const tool = this.registry.find((item) => item.key === key);
    if (!tool) {
      throw new NotFoundException('Ferramenta não encontrada.');
    }
    return tool;
  }

  /**
   * Configuração completa (catálogo + estado por tenant) — usado pela tela
   * de Configurações > IA > Ferramentas.
   *
   * O padrão é LIGADO e em "Permitir". Antes tudo nascia desligado e em
   * "Aprovar", e o resultado era uma IA que não fazia nada numa empresa
   * recém-configurada — sem que ninguém entendesse por quê. A pior delas
   * era "Transferir atendimento" desligada: a IA prometia um humano e não
   * tinha como cumprir.
   *
   * As quatro ferramentas atuais são seguras por natureza: leem cadastro,
   * criam tarefa interna, passam a conversa adiante e anotam preferência do
   * cliente. Nenhuma gasta dinheiro nem fala com o mundo externo. Uma que
   * fizesse isso entraria com padrão diferente, e o comentário aqui é o
   * lembrete de que essa distinção existe.
   */
  async listConfigured(): Promise<ConfiguredTool[]> {
    const configured = await this.prisma.db.aiTool.findMany();
    const byKey = new Map(configured.map((tool) => [tool.key, tool]));

    return this.registry.map((tool) => ({
      key: tool.key,
      name: tool.name,
      description: tool.description,
      enabled: byKey.get(tool.key)?.enabled ?? true,
      permission: byKey.get(tool.key)?.permission ?? 'ALLOW',
    }));
  }

  async setConfig(
    key: string,
    data: { enabled?: boolean; permission?: AiToolPermission },
  ): Promise<ConfiguredTool> {
    const tool = this.findInRegistry(key);
    const tenantId = this.prisma.tenantId;

    // O padrão da COLUNA no banco é o oposto do padrão que a tela promete
    // (`enabled: false`/`REQUIRES_APPROVAL` na migração, contra "ligada e em
    // Permitir" de `listConfigured`) — de propósito, porque uma ferramenta
    // nova e perigosa deve nascer travada até alguém decidir. O efeito
    // colateral: sem preencher os dois campos aqui, `PATCH` só a permissão
    // de uma ferramenta que ninguém tinha tocado ainda criava a linha com
    // `enabled: false` por baixo — desligava a ferramenta de verdade, sem
    // que o clique tivesse pedido isso. Preencher os dois no `create`,
    // usando o que veio no PATCH e caindo pro padrão da TELA (não da
    // coluna) pro campo que não veio, fecha essa lacuna.
    const updated = await this.prisma.db.aiTool.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: {
        tenantId,
        key,
        enabled: data.enabled ?? true,
        permission: data.permission ?? 'ALLOW',
      },
      update: data,
    });

    return {
      key: tool.key,
      name: tool.name,
      description: tool.description,
      enabled: updated.enabled,
      permission: updated.permission,
    };
  }

  /**
   * Ferramentas habilitadas, no formato que o AiProvider entende — chamado
   * pelo AiEngineService a cada resposta. transferToQueue ganha um enum
   * dinâmico com as filas reais do tenant, pra IA nunca inventar uma
   * fila que não existe.
   */
  async getEnabledDeclarations(): Promise<AiToolDeclaration[]> {
    // Ferramenta sem linha no banco é ferramenta que a empresa nunca
    // configurou — e o padrão dela é ligada (ver listConfigured). Buscar só
    // `enabled: true` deixaria de fora justamente as que ninguém tocou, que
    // são a maioria numa conta nova.
    const configured = await this.prisma.db.aiTool.findMany();
    const desligadas = new Set(
      configured.filter((tool) => !tool.enabled).map((tool) => tool.key),
    );
    const enabledKeys = new Set(
      this.registry
        .map((tool) => tool.key)
        .filter((key) => !desligadas.has(key)),
    );

    // A memória do cliente tem UM controle, não dois.
    //
    // Havia "Memória do cliente" (Nada / Só o importante / Detalhes) dizendo
    // O QUE guardar, e uma ferramenta "Lembrar dados do cliente" dizendo SE
    // podia guardar. Duas chaves pro mesmo comportamento, capazes de se
    // contradizer: memória em "Só o importante" com a ferramenta desligada
    // prometia lembrar e não lembrava.
    //
    // Agora a memória manda. Em "Nada", a ferramenta não é nem oferecida ao
    // modelo; em qualquer outro modo, ela existe.
    const memoryMode = await this.memoryMode();
    if (memoryMode === 'NONE') {
      enabledKeys.delete('rememberCustomerInfo');
    }

    // Ferramentas do Dinoo só existem para quem ligou a integração.
    if (!(await this.dinoo.ligada().catch(() => false))) {
      for (const key of [...enabledKeys])
        if (key.startsWith('dinoo')) enabledKeys.delete(key);
    }

    const enabledTools = this.registry.filter((tool) =>
      enabledKeys.has(tool.key),
    );
    const escalates = enabledKeys.has('transferToQueue');
    const [queues, rules, collectionFields] = await Promise.all([
      escalates ? this.prisma.db.queue.findMany() : Promise.resolve([]),
      escalates ? this.routing.listForAi() : Promise.resolve([]),
      enabledKeys.has('collectCustomerData')
        ? this.collection.describeForAi()
        : Promise.resolve([]),
    ]);

    return enabledTools.map((tool) => {
      // O limite do que pode ser guardado vai na própria descrição da
      // ferramenta: é assim que a IA sabe onde parar antes de chamar.
      if (tool.key === 'rememberCustomerInfo') {
        return {
          name: tool.key,
          description:
            memoryMode === 'IMPORTANT_ONLY'
              ? `${tool.description} Guarde SOMENTE o essencial pra um próximo atendimento (como profissão, preferência de tratamento ou assunto recorrente). Não registre detalhes triviais da conversa.`
              : `${tool.description} Pode registrar detalhes gerais úteis que aparecerem na conversa.`,
          parametersSchema: tool.parametersSchema,
        };
      }

      if (tool.key === 'collectCustomerData') {
        if (collectionFields.length === 0) {
          return {
            name: tool.key,
            description: tool.description,
            parametersSchema: tool.parametersSchema,
          };
        }
        const schema = JSON.parse(JSON.stringify(tool.parametersSchema)) as {
          properties: {
            values: {
              description: string;
              properties?: Record<string, unknown>;
            };
          };
        };
        // Cada campo vira uma propriedade nomeada, então a IA usa a chave
        // certa em vez de inventar ("cpf" vs "CPF" vs "documento").
        schema.properties.values.properties = Object.fromEntries(
          collectionFields.map((field) => [
            field.key,
            {
              type: 'string',
              description: `${field.label}${field.hint ? ` (${field.hint})` : ''}`,
            },
          ]),
        );
        schema.properties.values.description = `Dados a coletar: ${collectionFields
          .map(
            (field) =>
              `${field.key} = ${field.label}${field.required ? ' (obrigatório)' : ''}`,
          )
          .join(' | ')}`;
        return {
          name: tool.key,
          description: tool.description,
          parametersSchema: schema,
        };
      }

      if (
        tool.key !== 'transferToQueue' ||
        (queues.length === 0 && rules.length === 0)
      ) {
        return {
          name: tool.key,
          description: tool.description,
          parametersSchema: tool.parametersSchema,
        };
      }

      const schema = JSON.parse(JSON.stringify(tool.parametersSchema)) as {
        properties: Record<string, { description: string; enum?: string[] }>;
      };

      if (queues.length > 0) {
        schema.properties.queueKey.enum = queues.map((queue) => queue.key);
        schema.properties.queueKey.description = `Fila mais apropriada: ${queues
          .map((queue) => `${queue.key} (${queue.name})`)
          .join(', ')}. Deixe vazio se nenhuma se aplicar.`;
      }

      // As regras entram como enum fechado com a descrição do assunto do
      // lado — é isso que deixa a IA mandar "cobrança" pra pessoa certa
      // sem nunca inventar uma regra que não existe.
      if (rules.length > 0) {
        schema.properties.ruleKey = {
          enum: rules.map((rule) => rule.key),
          description: `Regra de direcionamento que combina com o assunto: ${rules
            .map((rule) => `${rule.key} (${rule.subject})`)
            .join(' | ')}. Deixe vazio se nenhuma combinar.`,
        };
      }

      return {
        name: tool.key,
        description: tool.description,
        parametersSchema: schema,
      };
    });
  }

  /**
   * Executa respeitando a permissão configurada. A IA decide QUAL
   * ferramenta usar; isto aqui decide SE ela tem permissão — a IA nunca
   * pula essa checagem.
   */
  async execute(
    key: string,
    args: Record<string, unknown>,
    conversationId: string,
  ): Promise<AiToolCallResult> {
    const tool = this.registry.find((item) => item.key === key);
    if (!tool) {
      return { error: `Ferramenta "${key}" desconhecida.` };
    }

    const config = await this.prisma.db.aiTool.findFirst({ where: { key } });

    /**
     * Sem linha no banco, vale o padrão do catálogo — o MESMO que a tela
     * mostra (ver `listConfigured`).
     *
     * Aqui o padrão tinha ficado em "Aprovar" enquanto a tela e a
     * declaração ao modelo já usavam "Permitir", e empresa que nunca abriu
     * Configurações > IA > Ferramentas não tem linha nenhuma gravada — ou
     * seja, toda conta nova. O efeito era pior que uma ferramenta
     * desligada: a tela mostrava tudo em "Permitir", o modelo recebia as
     * ferramentas normalmente, chamava `transferToQueue`, e a execução
     * respondia "isto exige aprovação de um humano". Ninguém era
     * transferido, cada tentativa deixava uma tarefa "Aprovar: Transferir
     * atendimento" pra trás, e `collectCustomerData` também não gravava
     * nada — o que trancava a transferência de vez, já que a barreira de
     * coleta exige justamente esses dados.
     *
     * `enabled` é conferido aqui também. Desligada, a ferramenta some da
     * lista oferecida ao modelo, mas isso é só o pedido: o nome dela
     * continua no histórico da conversa e a chamada pode voltar de lá.
     * Quem decide o que acontece é esta função, não o prompt.
     */
    if (config?.enabled === false) {
      return { error: 'Esta ferramenta não está disponível.' };
    }

    const permission = config?.permission ?? 'ALLOW';

    if (permission === 'DENY') {
      return { error: 'Esta ferramenta não está disponível.' };
    }

    // Segunda barreira do modo de memória: mesmo que a ferramenta escape na
    // declaração (config antiga em cache do provedor, por exemplo), com
    // NONE nada é gravado.
    if (
      key === 'rememberCustomerInfo' &&
      (await this.memoryMode()) === 'NONE'
    ) {
      return {
        error: 'Guardar dados do cliente está desativado nesta empresa.',
      };
    }

    if (permission === 'REQUIRES_APPROVAL') {
      // Nunca executa sozinha quando exige aprovação — cria uma tarefa pra
      // um humano revisar e avisa a IA que precisa aguardar, em vez de
      // aprovar e retomar a ação automaticamente depois (esse fluxo de
      // "aprovar e retomar" ainda não existe).
      await this.prisma.db.task.create({
        data: {
          tenantId: this.prisma.tenantId,
          conversationId,
          title: `Aprovar: ${tool.name}`,
          description: `A IA quis usar "${tool.name}" com os parâmetros: ${JSON.stringify(args)}.`,
          createdByAi: true,
        },
      });
      return {
        error:
          'Esta ação exige aprovação de um humano antes de acontecer. Um responsável da equipe vai revisar.',
      };
    }

    try {
      const output = await tool.execute(args, { conversationId });
      return { output };
    } catch (error) {
      return {
        error:
          error instanceof Error
            ? error.message
            : 'Falha ao executar a ferramenta.',
      };
    }
  }
}
