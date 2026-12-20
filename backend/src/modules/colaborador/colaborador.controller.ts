import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ColaboradorService } from './colaborador.service';
import { DadosPessoaisService } from './dados-pessoais.service';
import { CreateColaboradorDto } from './dto/create-colaborador.dto';
import { PIPE_DOS_DADOS_PESSOAIS, type PedidoDosDadosPessoais } from './dto/dados-pessoais.dto';

@Controller('colaboradores')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class ColaboradorController {
  constructor(
    private readonly service: ColaboradorService,
    private readonly dadosPessoais: DadosPessoaisService,
  ) {}

  @Post()
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateColaboradorDto,
    @UnidadeAtual() unidadeId: string | null,
  ) {
    return this.service.create(user.tenantId, dto, user.categoria, unidadeId, user);
  }

  @Get()
  @RequirePerm('cadastros')
  findAll(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
  ) {
    return this.service.findAll(user.tenantId, unidadeId, user.categoria);
  }

  @Patch(':id')
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateColaboradorDto,
  ) {
    return this.service.update(user.tenantId, id, dto, user);
  }

  @Delete(':id')
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remove(user.tenantId, id, user);
  }

  // Reset de senha pelo gestor (recuperação sem e-mail).
  @Post(':id/senha')
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  definirSenha(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { email?: string; senha?: string; gerar?: boolean },
  ) {
    return this.service.definirSenha(user, id, dto);
  }

  // Os dados pessoais (mig 576): CPF, sexo e nascimento, e o sinal da escala que vem deles (mig 577). Só na NUVEM (a tabela é
  // só-nuvem: no servidor da loja o `CloudOnlyGuard` responde 404 e a tela diz que se informam pelo Regem na internet); só o
  // presidente e o gerente, com a hierarquia do editar e a loja em uso (`DadosPessoaisService`). O Mister não lê nem grava
  // (o mapa: a leitura é `pessoal`, a gravação só pela tela).
  @Get(':id/dados-pessoais')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  lerDadosPessoais(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Param('id') id: string,
  ) {
    return this.dadosPessoais.ler(user, unidadeId, id);
  }

  // Ausente mantém, null apaga; só `cpf`, `sexo` e `dataNascimento` (o pipe recusa o resto com 400).
  @Put(':id/dados-pessoais')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequirePerm('cadastros')
  salvarDadosPessoais(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Param('id') id: string,
    @Body(PIPE_DOS_DADOS_PESSOAIS) dto: PedidoDosDadosPessoais,
  ) {
    return this.dadosPessoais.salvar(user, unidadeId, id, dto);
  }

  // Acesso ao sistema (presidente/C&O): associa perfil, libera app, bloqueia/ativa.
  @Patch(':id/acesso')
  @Roles('presidente')
  @RequirePerm('acessos')
  atualizarAcesso(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    dto: {
      perfilAcessoId?: string;
      appHabilitado?: boolean;
      status?: string;
      podeNuvem?: boolean;
    },
  ) {
    return this.service.atualizarAcesso(user, id, dto);
  }
}
