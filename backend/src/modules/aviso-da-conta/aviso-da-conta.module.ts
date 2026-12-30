import { Module } from '@nestjs/common';
import { AvisoDaContaController } from './aviso-da-conta.controller';
import { AvisoDaContaService } from './aviso-da-conta.service';

// O aviso na hora de lançar (regras do salão, fase ST2, mig 658). Sobe na nuvem E no servidor da loja, e por isso não importa o módulo das regras,
// que é só da nuvem (ERR-321): aqui só se lê a linha que desceu.
@Module({ controllers: [AvisoDaContaController], providers: [AvisoDaContaService] })
export class AvisoDaContaModule {}
