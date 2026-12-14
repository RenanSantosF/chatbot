import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAXIMO_DE_DIAS } from './contas-da-plataforma.service';
import { EVENTOS_DO_NAVEGADOR } from './registro-de-eventos.service';

/** Um passo anônimo, mandado pela landing ou pela tela de cadastro. */
export class EventoDoNavegadorDto {
  @IsIn(EVENTOS_DO_NAVEGADOR)
  tipo!: string;

  /** Id gerado no navegador — só letras, números e hífen, pra não virar lixo no banco. */
  @Matches(/^[A-Za-z0-9-]{8,64}$/)
  visitante!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  caminho?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  referencia?: string;

  @IsOptional()
  @IsObject()
  utm?: Record<string, string>;
}

/** Erro da tela, mandado pelo navegador. */
export class ErroDoNavegadorDto {
  @IsString()
  @MaxLength(500)
  mensagem!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  pilha?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  rota?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  status?: number;
}

/** Dias de acesso dados pelo dono da plataforma a uma conta. */
export class LiberarDiasDto {
  @IsInt()
  @Min(1)
  @Max(MAXIMO_DE_DIAS)
  dias!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  nota?: string;

  /** Empurra também a próxima cobrança do Stripe (quando há assinatura). */
  @IsOptional()
  @IsBoolean()
  adiarCobranca?: boolean;
}

/** O nome da empresa, digitado — a prova de que é essa a conta a apagar. */
export class ApagarContaDto {
  @IsString()
  @MaxLength(200)
  confirmacao!: string;
}

/** Preço mensal do plano, em centavos (R$ 1,00 a R$ 10.000,00). */
export class PrecoDoPlanoDto {
  @IsInt()
  @Min(100)
  @Max(1_000_000)
  centavos!: number;
}

/** Um pacote avulso de respostas de IA: tamanho e preço em centavos. */
export class PacoteDto {
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantidade!: number;

  @IsInt()
  @Min(100)
  @Max(10_000_000)
  centavos!: number;
}

export class PacotesDto {
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => PacoteDto)
  pacotes!: PacoteDto[];
}
