import { Module } from '@nestjs/common';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoModule } from '../ponto/ponto.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { GorjetaController, MinhaGorjetaController } from './gorjeta/gorjeta.controller';
import { GorjetaEnvioService } from './gorjeta/gorjeta-envio.service';
import { GorjetaRecadoService } from './gorjeta/gorjeta-recado.service';
import { GorjetaService } from './gorjeta/gorjeta.service';
import { MinhaGorjetaService } from './gorjeta/minha-gorjeta.service';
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

// Os prazos das pessoas, a ficha do sindicato (fase D1, mig 625) e a gorjeta do mês (fase D4, mig 636). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum
// outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). A Escala, o ponto, o desligamento, a
// Contratação e o leitor de documentos são só lidos, pelas tabelas deles; das férias combinadas, só a data vai para a Escala. O PIN de
// aprovação é o do Mister (as funções de `mister-aprovacao.service.ts`, sem o módulo), e a auditoria vem do módulo global.
//
// A gorjeta lê as horas do `PontoService` e, na loja que bate o ponto na Secullum, do `PontoOficialConsultaService`, que só lê as tabelas da nuvem
// e por isso entra aqui como provider (o módulo dele, que é global, não o exporta). A planilha dela sai pelo WhatsApp da loja.
@Module({
  imports: [PontoModule, WhatsappModule],
  controllers: [PrazosPessoasController, GorjetaController, MinhaGorjetaController],
  providers: [
    PrazosPessoasService, PrazosPessoasAcoesService, PrazosPessoasDadosService, PrazosPessoasFeriasService, PrazosPessoasSaidaService,
    PrazosPessoasLicencaService, PrazosPessoasSindicatoService, PrazosPessoasRecadoService, PrazosPessoasAjustesService, PrazosPessoasPinService,
    GorjetaService, GorjetaEnvioService, GorjetaRecadoService, MinhaGorjetaService, PontoOficialConsultaService,
  ],
})
export class PrazosPessoasModule {}
