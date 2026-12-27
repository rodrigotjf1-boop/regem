import { Module } from '@nestjs/common';
import { PrazosPessoasAcoesService } from './prazos-pessoas-acoes.service';
import { PrazosPessoasAjustesService } from './prazos-pessoas-ajustes.service';
import { PrazosPessoasDadosService } from './prazos-pessoas-dados.service';
import { PrazosPessoasFeriasService } from './prazos-pessoas-ferias.service';
import { PrazosPessoasLicencaService } from './prazos-pessoas-licenca.service';
import { PrazosPessoasPinService } from './prazos-pessoas-pin.service';
import { PrazosPessoasRecadoService } from './prazos-pessoas-recado.service';
import { PrazosPessoasSaidaService } from './prazos-pessoas-saida.service';
import { PrazosPessoasSindicatoService } from './prazos-pessoas-sindicato.service';
import { PrazosPessoasController } from './prazos-pessoas.controller';
import { PrazosPessoasService } from './prazos-pessoas.service';

// Os prazos das pessoas e a ficha do sindicato (fase D1, mig 625). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum
// outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). A Escala, o ponto, o desligamento, a
// Contratação e o leitor de documentos são só lidos, pelas tabelas deles; das férias combinadas, só a data vai para a Escala. O PIN de
// aprovação é o do Mister (as funções de `mister-aprovacao.service.ts`, sem o módulo), e a auditoria vem do módulo global.
@Module({
  controllers: [PrazosPessoasController],
  providers: [
    PrazosPessoasService, PrazosPessoasAcoesService, PrazosPessoasDadosService, PrazosPessoasFeriasService, PrazosPessoasSaidaService,
    PrazosPessoasLicencaService, PrazosPessoasSindicatoService, PrazosPessoasRecadoService, PrazosPessoasAjustesService, PrazosPessoasPinService,
  ],
})
export class PrazosPessoasModule {}
