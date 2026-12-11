import { Body, Controller, Delete, Get, Patch, Put } from '@nestjs/common';
import { RequiresPermission } from '../../common/auth/permission.decorator';
import { AtualizarDinooDto, ConectarDinooDto } from './dto/dinoo.dto';
import { DinooService } from './dinoo.service';

/** Configurações → Integração Dinoo. */
@Controller('integrations/dinoo')
export class DinooController {
  constructor(private readonly dinoo: DinooService) {}

  @Get()
  get() {
    return this.dinoo.paraOPainel();
  }

  @Put()
  @RequiresPermission('ai.manage')
  conectar(@Body() dto: ConectarDinooDto) {
    return this.dinoo.conectar(dto.baseUrl, dto.apiKey);
  }

  @Patch()
  @RequiresPermission('ai.manage')
  atualizar(@Body() dto: AtualizarDinooDto) {
    return this.dinoo.atualizar(dto.enabled ?? true);
  }

  @Delete()
  @RequiresPermission('ai.manage')
  desconectar() {
    return this.dinoo.desconectar();
  }
}
