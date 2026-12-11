import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ConectarDinooDto {
  @IsString()
  @IsNotEmpty()
  baseUrl: string;

  @IsString()
  @IsNotEmpty()
  apiKey: string;
}

export class AtualizarDinooDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
