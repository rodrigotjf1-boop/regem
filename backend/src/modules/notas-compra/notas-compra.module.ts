import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { NotasCompraController } from './notas-compra.controller';
import { NotasCompraRotina } from './notas-compra.rotina';
import { ABRIR_O_CERTIFICADO, abrirCertificadoDaLoja, NotasCompraService } from './notas-compra.service';
import { TRANSPORTE_DA_SEFAZ_NACIONAL, TransporteSefazNacionalReal } from './transporte-sefaz-nacional';

// Notas de compra pela SEFAZ (fase N1; mig 612). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e nenhum outro
// módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). O PIN de aprovação é o do Mister
// (as funções de `mister-aprovacao.service.ts`, sem o módulo); o certificado é o do cupom (`fiscal/credencial.ts`); a auditoria
// vem do módulo global. O transporte e a abertura do certificado vão por token — o teste põe os falsos (nunca a SEFAZ de verdade).
// O `ModuloModule`: "Avisar o presidente" só promete o aviso com o Mister ligado na loja.
@Module({
  imports: [ModuloModule],
  controllers: [NotasCompraController],
  providers: [
    NotasCompraService,
    NotasCompraRotina,
    { provide: TRANSPORTE_DA_SEFAZ_NACIONAL, useClass: TransporteSefazNacionalReal },
    { provide: ABRIR_O_CERTIFICADO, useValue: abrirCertificadoDaLoja },
  ],
})
export class NotasCompraModule {}
