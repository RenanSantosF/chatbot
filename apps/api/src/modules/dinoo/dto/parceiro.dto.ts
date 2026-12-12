import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** O que o Dinoo manda ao ativar o Bellis para uma loja. */
export class AtivarPeloDinooDto {
  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nomeDono: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nomeLoja: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  baseUrl: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  apiKey: string;
}

export class AceitarConviteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  token: string;
}
