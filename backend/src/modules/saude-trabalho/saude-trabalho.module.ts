import { Module } from '@nestjs/common';
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';
import { SaudeTrabalhoController } from './saude-trabalho.controller';
import { SaudeTrabalhoService } from './saude-trabalho.service';

// Saúde e segurança do trabalho (fase SS1, mig 632): o exame, os treinos e o equipamento de cada pessoa, só as datas. Só NUVEM: registrado
// em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor
// da loja). Quem precisa das datas em outra peça lê por `lerEquipeDaSaude`, que recebe o banco. A admissão, a rescisão e o ponto são só
// lidos, pelas tabelas deles, e a auditoria vem do módulo global.
@Module({
  controllers: [SaudeTrabalhoController],
  providers: [SaudeTrabalhoService, SaudeTrabalhoGruposService, SaudeTrabalhoAjustesService],
})
export class SaudeTrabalhoModule {}
