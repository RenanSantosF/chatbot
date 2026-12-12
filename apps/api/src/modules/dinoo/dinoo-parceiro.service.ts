import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantsService } from '../tenants/tenants.service';
import type { AtivarPeloDinooDto } from './dto/parceiro.dto';
import { normalizarUrl } from './dinoo-assinatura';

/** O link de criar senha: a pessoa clica na hora, no próprio painel do Dinoo. */
const VALIDADE_DO_LINK_MS = 24 * 60 * 60 * 1000;
/** O convite de quem já tem conta: dá tempo de lembrar a senha. */
const VALIDADE_DO_CONVITE_MS = 7 * 24 * 60 * 60 * 1000;

export const hashDoToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/**
 * Ativação do Bellis com um clique, a partir do painel do Dinoo.
 *
 * E-mail novo: a conta nasce aqui (empresa + dono) e o controller já liga a
 * integração; a pessoa só cria a senha. E-mail que já tem conta: nada é
 * ligado sem ela entrar e aceitar (ver ConviteDinoo no schema).
 */
@Injectable()
export class DinooParceiroService {
  private readonly logger = new Logger(DinooParceiroService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
    private readonly tenants: TenantsService,
  ) {}

  urlDoPainel(): string {
    return (
      process.env.WEB_APP_URL?.trim().replace(/\/+$/, '') ||
      'http://localhost:3000'
    );
  }

  async contaDoEmail(email: string) {
    return this.prisma.client.user.findFirst({
      where: { email: { equals: email.trim(), mode: 'insensitive' } },
      select: { id: true, tenantId: true },
    });
  }

  /** Empresa + dono, com uma senha que ninguém sabe (a pessoa cria a dela). */
  async criarConta(dto: AtivarPeloDinooDto) {
    const slug = await this.tenants.generateUniqueSlug(dto.nomeLoja);
    const passwordHash = await bcrypt.hash(
      randomBytes(24).toString('base64url'),
      12,
    );
    return this.prisma.client.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: dto.nomeLoja.trim(),
          slug,
          timezone: 'America/Sao_Paulo',
          status: 'TRIAL',
          comoConheceu: 'dinoo',
        },
      });
      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: dto.nomeDono.trim(),
          email: dto.email.trim().toLowerCase(),
          passwordHash,
          role: 'OWNER',
          status: 'ACTIVE',
        },
      });
      await tx.aiSettings.create({ data: { tenantId: tenant.id } });
      return { tenantId: tenant.id, userId: user.id };
    });
  }

  /** Conectar falhou: a conta recém-criada não fica órfã. */
  async desfazerConta(tenantId: string) {
    await this.prisma.client.tenant
      .delete({ where: { id: tenantId } })
      .catch((e: Error) => this.logger.error(`desfazer conta: ${e.message}`));
  }

  /** Link de "criar senha", no mesmo fluxo do "esqueci minha senha". */
  async linkDeCriarSenha(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.client.redefinicaoDeSenha.create({
      data: {
        userId,
        tokenHash: hashDoToken(token),
        expiraEm: new Date(Date.now() + VALIDADE_DO_LINK_MS),
      },
    });
    return `${this.urlDoPainel()}/redefinir-senha?token=${token}&origem=dinoo`;
  }

  async criarConvite(tenantId: string, dto: AtivarPeloDinooDto) {
    const token = randomBytes(32).toString('base64url');
    // Convite novo vence os anteriores desta empresa.
    await this.prisma.client.$transaction([
      this.prisma.client.conviteDinoo.updateMany({
        where: { tenantId, usadoEm: null },
        data: { usadoEm: new Date() },
      }),
      this.prisma.client.conviteDinoo.create({
        data: {
          tenantId,
          tokenHash: hashDoToken(token),
          baseUrl: normalizarUrl(dto.baseUrl),
          apiKeyEncrypted: this.crypto.encrypt(dto.apiKey.trim()),
          storeName: dto.nomeLoja.trim(),
          expiraEm: new Date(Date.now() + VALIDADE_DO_CONVITE_MS),
        },
      }),
    ]);
    return `${this.urlDoPainel()}/conectar-dinoo?convite=${token}`;
  }
}
