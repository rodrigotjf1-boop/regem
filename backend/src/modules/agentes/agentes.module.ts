import { Global, Module } from '@nestjs/common';
import { AgentesController } from './agentes.controller';
import { AgentesService } from './agentes.service';

// As contas dos agentes (o Mister, o leitor de fotos e o atendente): um serviço por processo, para todo o app — a porta da IA,
// os fluxos e o cliente do hub olham para as MESMAS contas. Global, como o banco: quem usa só injeta. Sobe nos dois lados; no
// servidor da loja ele não conta nem para nada.
@Global()
@Module({
  controllers: [AgentesController],
  providers: [AgentesService],
  exports: [AgentesService],
})
export class AgentesModule {}
