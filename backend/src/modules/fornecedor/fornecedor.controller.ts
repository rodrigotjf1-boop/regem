import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { FornecedorService } from './fornecedor.service';
import { CreateFornecedorDto } from './dto/create-fornecedor.dto';

@Controller('fornecedores')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('cadastros')
export class FornecedorController {
  constructor(private readonly service: FornecedorService) {}

  // Busca e páginas no servidor (EST-R3-13 da auditoria do Estoque, rodada 3): o cadastro inteiro ia a cada tela (2.500
  // fornecedores = 986 KB). Todos OPCIONAIS — sem nenhum, a lista inteira de sempre (as telas antigas seguem iguais):
  //  · `busca`: parte do nome (ou do CNPJ); · `limite` (1–200) e `apos` (o `nome|id` do último da página anterior): a página,
  //    em ordem estável (nome, id); · `ids` (separados por vírgula, até 100): os escolhidos, para a tela recuperar o selecionado.
  @Get()
  @ApiQuery({ name: 'busca', required: false })
  @ApiQuery({ name: 'limite', required: false })
  @ApiQuery({ name: 'apos', required: false })
  @ApiQuery({ name: 'ids', required: false })
  findAll(
    @CurrentUser() user: AuthUser,
    @Query('busca') busca?: string,
    @Query('limite') limite?: string,
    @Query('apos') apos?: string,
    @Query('ids') ids?: string,
  ) {
    return this.service.findAll(user.tenantId, { busca, limite, apos, ids });
  }

  @Get('pendencias')
  @Roles('presidente', 'gerente')
  pendencias(@CurrentUser() user: AuthUser) {
    return this.service.pendencias(user.tenantId);
  }

  @Post()
  @Roles('presidente', 'gerente')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFornecedorDto) {
    return this.service.create(user.tenantId, dto);
  }

  @Patch(':id')
  @Roles('presidente', 'gerente')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateFornecedorDto,
  ) {
    return this.service.update(user.tenantId, id, dto);
  }

  @Delete(':id')
  @Roles('presidente', 'gerente')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remove(user.tenantId, id);
  }
}
