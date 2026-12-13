import { Controller, Get } from '@nestjs/common';
import { TenantPrismaService } from '../../common/prisma/tenant-prisma.service';
import { DinooService } from '../dinoo/dinoo.service';
import { EstadoDoCanalService } from '../whatsapp/canal/estado-do-canal.service';
import { AiEngineService } from './ai-engine.service';
import { AiToolsService } from './tools/ai-tools.service';

/**
 * Tudo o que precisa estar certo para o robô vender pelo Dinoo, numa tela.
 *
 * A integração dependia de cinco peças espalhadas por quatro telas (código
 * do Dinoo, WhatsApp pareado, IA ligada, ferramentas, avisos) e não havia
 * lugar que dissesse qual faltava. A loja via "Ligada" e o cliente ficava
 * sem resposta porque a IA estava desligada — ou a chave tinha sido
 * trocada no Dinoo e ninguém soube.
 *
 * Fica no módulo da IA porque é ele que conhece motor e ferramentas, e já
 * importa o Dinoo e o WhatsApp.
 */
@Controller('integrations/dinoo/saude')
export class DinooSaudeController {
  constructor(
    private readonly prisma: TenantPrismaService,
    private readonly dinoo: DinooService,
    private readonly canal: EstadoDoCanalService,
    private readonly motor: AiEngineService,
    private readonly ferramentas: AiToolsService,
  ) {}

  @Get()
  async saude() {
    const [dinoo, painel, whatsapp, ia, tools] = await Promise.all([
      this.dinoo.testar(),
      this.dinoo.paraOPainel(),
      this.canal.doTenant(this.prisma.tenantId),
      this.motor.diagnostico(),
      this.ferramentas.listConfigured(),
    ]);
    const doDinoo = tools.filter((t) => t.key.startsWith('dinoo'));
    const desligadas = doDinoo
      .filter((t) => !t.enabled || t.permission === 'DENY')
      .map((t) => t.name);
    const comAprovacao = doDinoo
      .filter((t) => t.enabled && t.permission === 'REQUIRES_APPROVAL')
      .map((t) => t.name);
    return {
      dinoo,
      whatsapp: {
        ok: whatsapp.estado === 'CONECTADO',
        estado: whatsapp.estado,
      },
      ia: { ok: ia.pode, motivo: ia.motivo ?? null },
      ferramentas: {
        ok: desligadas.length === 0 && comAprovacao.length === 0,
        desligadas,
        comAprovacao,
      },
      avisos: { ok: painel.avisos },
    };
  }
}
