import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ConectarDinooDto {
  /** Opcional quando `apiKey` é o código de conexão (dnc_…). */
  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsString()
  @IsNotEmpty()
  apiKey: string;
}

export class AtualizarDinooDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
