import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { TenantPrismaService } from '../../common/prisma/tenant-prisma.service';
import { normalizarUrl, urlPublicaDaApi } from './dinoo-assinatura';
import { DinooPlanoService } from './dinoo-plano.service';
import { lerCodigoDeConexao } from './dinoo-parceiro';

/** Erro do Dinoo com o status HTTP: 401/403 é chave velha, o resto é falha. */
export class ErroDoDinoo extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Como o Dinoo descreve um pedido para o robô (/bot/orders). */
export interface PedidoResumido {
  id: string;
  codigo: string;
  status: string;
  tipo: string;
  total: string;
  feitoEm: string;
  agendadoPara?: string;
  itens: string[];
  acompanhar: string;
}

export interface PedidoDinoo {
  type: 'DELIVERY' | 'PICKUP';
  customer: { name: string; phone: string };
  items: {
    productId: string;
    quantity: number;
    notes?: string;
    additionalIds?: string[];
  }[];
  address?: {
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    /** Vazios: o Dinoo usa a cidade e a UF da loja; CEP pode faltar. */
    city?: string;
    state?: string;
    zipCode?: string;
    reference?: string;
  };
  /** Ponto que o cliente mandou pelo WhatsApp (📍), quando mandou. */
  location?: { lat: number; lng: number };
  payment: string;
  /** Em dinheiro: com quanto o cliente vai pagar, em centavos. */
  changeForCents?: number;
  notes?: string;
  /** "AAAA-MM-DD HH:MM" no relógio da loja; ausente é para agora. */
  scheduledLocal?: string;
}

/**
 * Fala com o sistema de pedidos Dinoo em nome da empresa (tenant) logada.
 * A chave é gerada pela loja no painel do Dinoo (WhatsApp com IA).
 */
@Injectable()
export class DinooService {
  private readonly logger = new Logger(DinooService.name);

  constructor(
    private readonly prisma: TenantPrismaService,
    private readonly crypto: EncryptionService,
    private readonly plano: DinooPlanoService,
  ) {}

  async paraOPainel() {
    const i = await this.prisma.db.dinooIntegration.findFirst();
    return {
      conectado: Boolean(i),
      enabled: i?.enabled ?? false,
      baseUrl: i?.baseUrl ?? null,
      loja: i?.storeName ?? null,
      avisos: Boolean(i?.webhookSecretEncrypted),
    };
  }

  /**
   * Testa a chave, registra o webhook dos avisos e guarda tudo cifrado.
   * Falhou em qualquer passo, nada é salvo.
   */
  async conectar(baseUrlCru: string | undefined, apiKey: string) {
    // O "código de conexão" do Dinoo traz endereço e chave num campo só.
    const codigo = lerCodigoDeConexao(apiKey);
    if (!codigo && !baseUrlCru?.trim())
      throw new BadRequestException(
        'Cole o código de conexão do Dinoo (começa com dnc_).',
      );
    const baseUrl = normalizarUrl(codigo?.baseUrl ?? baseUrlCru ?? '');
    const key = (codigo?.apiKey ?? apiKey).trim();
    const loja = await this.chamar<{ name: string }>(
      { baseUrl, key },
      '/bot/store',
    ).catch((e: Error) => {
      if (e instanceof ErroDoDinoo && (e.status === 401 || e.status === 403))
        throw new BadRequestException(
          'O Dinoo recusou este código: ele já foi trocado por um mais novo. No Dinoo, toque em "Gerar código novo" e cole o código que aparecer.',
        );
      throw new BadRequestException(
        `Não deu para falar com o Dinoo: ${e.message}`,
      );
    });
    const publica = urlPublicaDaApi(process.env.API_PUBLIC_URL);
    let segredo: string | null = null;
    if (publica) {
      // O número pareado aqui vira o WhatsApp da loja no Dinoo: o pedido do
      // site vai para ele, e os avisos saem dele. Depois, cada troca de
      // aparelho é avisada pelo webhook da Evolution (DinooNumeroService).
      const pareado = await this.prisma.db.evolutionSettings.findFirst({
        select: { connectedPhone: true },
      });
      const r = await this.chamar<{ secret: string }>(
        { baseUrl, key },
        '/bot/webhook',
        {
          method: 'POST',
          body: {
            url: `${publica}/api/integrations/dinoo/webhook/${this.prisma.tenantId}`,
            ...(pareado?.connectedPhone
              ? { whatsappNumber: pareado.connectedPhone }
              : {}),
          },
        },
      );
      segredo = r.secret;
    } else {
      this.logger.warn(
        'API_PUBLIC_URL ausente: os avisos de pedido não serão recebidos.',
      );
    }
    const dados = {
      baseUrl,
      apiKeyEncrypted: this.crypto.encrypt(key),
      webhookSecretEncrypted: segredo ? this.crypto.encrypt(segredo) : null,
      storeName: loja.name,
      enabled: true,
    };
    const atual = await this.prisma.db.dinooIntegration.findFirst({
      select: { id: true },
    });
    if (atual) {
      await this.prisma.db.dinooIntegration.update({
        where: { id: atual.id },
        data: dados,
      });
    } else {
      await this.prisma.db.dinooIntegration.create({
        data: { tenantId: this.prisma.tenantId, ...dados },
      });
    }
    // Plano do Dinoo com Bellis incluído libera esta conta na hora.
    await this.plano
      .sincronizar(this.prisma.tenantId)
      .catch((e: Error) => this.logger.warn(`plano do Dinoo: ${e.message}`));
    return this.paraOPainel();
  }

  /** O que o convite vindo do Dinoo traz, para a tela mostrar antes de aceitar. */
  async convite(token: string) {
    const c = await this.conviteValido(token);
    return { loja: c.storeName, baseUrl: c.baseUrl };
  }

  /** Aceita o convite: só alguém logado NESTA empresa liga a integração. */
  async aceitarConvite(token: string) {
    const c = await this.conviteValido(token);
    const usado = await this.prisma.db.conviteDinoo.updateMany({
      where: { id: c.id, usadoEm: null },
      data: { usadoEm: new Date() },
    });
    if (usado.count === 0)
      throw new BadRequestException('Este convite já foi usado.');
    return this.conectar(c.baseUrl, this.crypto.decrypt(c.apiKeyEncrypted));
  }

  private async conviteValido(token: string) {
    const c = await this.prisma.db.conviteDinoo.findFirst({
      where: {
        tokenHash: createHash('sha256').update(token).digest('hex'),
      },
    });
    // O escopo da empresa já filtra: convite de outra empresa nem aparece.
    if (!c)
      throw new ForbiddenException(
        'Convite não encontrado nesta conta. Entre com o e-mail usado no Dinoo.',
      );
    if (c.usadoEm)
      throw new BadRequestException(
        'Este convite já foi usado (ou um mais novo foi gerado no Dinoo).',
      );
    if (c.expiraEm.getTime() < Date.now())
      throw new BadRequestException(
        'Convite vencido. Toque em "Ativar o Bellis" no Dinoo de novo.',
      );
    return c;
  }

  async atualizar(enabled: boolean) {
    await this.prisma.db.dinooIntegration.updateMany({ data: { enabled } });
    return this.paraOPainel();
  }

  async desconectar() {
    await this.prisma.db.dinooIntegration.deleteMany({});
    // Sem vínculo, o plano de lá não libera mais nada aqui.
    await this.plano.sincronizar(this.prisma.tenantId);
    return this.paraOPainel();
  }

  /** Credenciais da empresa, ou null se não está ligada. */
  async credenciais(): Promise<{ baseUrl: string; key: string } | null> {
    const i = await this.prisma.db.dinooIntegration.findFirst();
    if (!i || !i.enabled) return null;
    return { baseUrl: i.baseUrl, key: this.crypto.decrypt(i.apiKeyEncrypted) };
  }

  async ligada(): Promise<boolean> {
    return (
      (await this.prisma.db.dinooIntegration.count({
        where: { enabled: true },
      })) > 0
    );
  }

  private async chamar<T>(
    c: { baseUrl: string; key: string },
    caminho: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const res = await fetch(`${c.baseUrl}${caminho}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${c.key}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    }).catch((e: Error) => {
      // "fetch failed" não diz nada para quem está colando o endereço.
      throw new Error(
        e.name === 'TimeoutError'
          ? 'o Dinoo demorou demais para responder. Tente de novo em instantes.'
          : `não achei o Dinoo em ${c.baseUrl}. Confira o endereço copiado da tela do Dinoo.`,
      );
    });
    const texto = await res.text();
    let corpo: unknown = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      corpo = texto;
    }
    if (!res.ok) {
      // Chave recusada: alguém gerou um código novo no Dinoo e este ficou
      // velho. A mensagem vai para a IA (que fala com o cliente) e para a
      // tela; "Chave da integração inválida" não ajuda nenhuma das duas.
      if (res.status === 401 || res.status === 403) {
        this.logger.warn(
          `Dinoo recusou a chave da empresa ${this.prisma.tenantId} (${caminho}).`,
        );
        throw new ErroDoDinoo(
          'o sistema de pedidos da loja está fora do ar agora. Peça desculpas ao cliente e diga que um atendente vai continuar o pedido.',
          res.status,
        );
      }
      const msg =
        corpo && typeof corpo === 'object' && 'message' in corpo
          ? corpo.message
          : `erro ${res.status}`;
      // A validação do Dinoo prefixa o campo ("address.Falta o número"): a
      // IA repassaria o prefixo ao cliente.
      const semCampo = (m: unknown) =>
        String(m).replace(/^(?:[a-zA-Z]+\.)+(?=[A-ZÀ-Ú])/, '');
      throw new ErroDoDinoo(
        Array.isArray(msg) ? msg.map(semCampo).join('; ') : semCampo(msg),
        res.status,
      );
    }
    return corpo as T;
  }

  /**
   * Fala com o Dinoo de verdade, como a IA faria: loja e cardápio. É o que
   * a tela de saúde da integração mostra — "ligada" no banco não quer dizer
   * que a chave ainda vale.
   */
  async testar(): Promise<{
    ok: boolean;
    erro?: 'desligada' | 'chave' | 'fora';
    detalhe?: string;
    loja?: string;
    aberta?: boolean;
    produtos?: number;
  }> {
    const c = await this.credenciais();
    if (!c) return { ok: false, erro: 'desligada' };
    try {
      const [loja, menu] = await Promise.all([
        this.chamar<{ name: string; isOpenNow: boolean }>(c, '/bot/store'),
        this.chamar<{ categorias: { produtos: unknown[] }[] }>(c, '/bot/menu'),
      ]);
      return {
        ok: true,
        loja: loja.name,
        aberta: loja.isOpenNow,
        produtos: menu.categorias.reduce(
          (n, cat) => n + cat.produtos.length,
          0,
        ),
      };
    } catch (e) {
      const status = e instanceof ErroDoDinoo ? e.status : 0;
      return {
        ok: false,
        erro: status === 401 || status === 403 ? 'chave' : 'fora',
        detalhe: (e as Error).message,
      };
    }
  }

  private async usar<T>(
    caminho: string,
    init?: { method?: string; body?: unknown },
  ): Promise<T> {
    const c = await this.credenciais();
    if (!c) throw new Error('Integração com o Dinoo desligada.');
    return this.chamar<T>(c, caminho, init);
  }

  loja() {
    return this.usar<Record<string, unknown>>('/bot/store');
  }

  cardapio() {
    return this.usar<Record<string, unknown>>('/bot/menu');
  }

  taxaDeEntrega(
    endereco: Record<string, string>,
    location?: { lat: number; lng: number },
  ) {
    return this.usar<Record<string, unknown>>('/bot/quote', {
      method: 'POST',
      body: { address: endereco, ...(location ? { location } : {}) },
    });
  }

  fazerPedido(pedido: PedidoDinoo) {
    return this.usar<Record<string, unknown>>('/bot/orders', {
      method: 'POST',
      body: pedido,
    });
  }

  /** O cliente respondeu SAIR: não recebe mais promoção da loja. */
  sairDasPromocoes(telefone: string) {
    return this.usar<{ ok: boolean; mudou: boolean }>('/bot/opt-out', {
      method: 'POST',
      body: { phone: telefone },
    });
  }

  /** Nome e endereços que o cliente já usou na loja. */
  clienteDoTelefone(telefone: string) {
    return this.usar<Record<string, unknown>>(
      `/bot/customer?phone=${encodeURIComponent(telefone)}`,
    );
  }

  pedidosDoTelefone(telefone: string) {
    return this.usar<Record<string, unknown>[]>(
      `/bot/orders?phone=${encodeURIComponent(telefone)}`,
    );
  }

  /**
   * Pedidos do cliente desta conversa, para o painel do atendente: quem
   * responde "cadê meu pedido?" vê o status sem abrir o Dinoo. Sem
   * integração, ou com o Dinoo fora, volta `ligada: false` e a seção some.
   */
  async pedidosDaConversa(conversationId: string): Promise<{
    ligada: boolean;
    pedidos: PedidoResumido[];
  }> {
    const c = await this.credenciais();
    if (!c) return { ligada: false, pedidos: [] };
    const conversa = await this.prisma.db.conversation
      .findFirst({
        where: { id: conversationId },
        select: { customer: { select: { phone: true } } },
      })
      .catch(() => null);
    const telefone = conversa?.customer?.phone;
    if (!telefone) return { ligada: true, pedidos: [] };
    try {
      const pedidos = await this.chamar<PedidoResumido[]>(
        c,
        `/bot/orders?phone=${encodeURIComponent(telefone)}`,
      );
      return { ligada: true, pedidos };
    } catch {
      return { ligada: false, pedidos: [] };
    }
  }
}
