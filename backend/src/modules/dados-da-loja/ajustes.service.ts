import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerAdvogado } from '../governo/governo.comum';
import { TEXTOS, conflito, exigirPresidente, nomeDoAutor, recusar } from './dados.comum';
import { diaCurto } from './dados.frases';
import { DIAS_DA_LEI } from './dados.regras';
import type { SalvarAjustesDto } from './dto/dados-da-loja.dto';
import { OsAjustes, lerAjustes } from './os-ajustes';
import { AvisosNosAjustes, QuemRecebeService } from './quem-recebe.service';
import { VezDoPedidoService } from './vez-do-pedido.service';

export interface AjustesNaTela extends OsAjustes {
  /** Os da lei: a loja não muda. */
  diasDaLei: number;
  /** O advogado que ajuda a decidir, quando vaza. Nulo: ninguém cadastrado. O contato muda em outra porta, com o PIN. */
  advogado: { nome: string | null } | null;
  /** Os avisos do Mister que esta tela mostra, como estão agora. Eles mudam em Mister › Avisos e relatórios. */
  avisa: AvisosNosAjustes;
  versao: number;
  quem: string | null;
  quando: string | null;
}

const CAMPOS = ['porOnde', 'email', 'oferecerCardapio', 'folgaDias', 'guardaImagemDias', 'perguntarMeses', 'gerenteCameras'] as const;

@Injectable()
export class AjustesDosDadosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly recebe: QuemRecebeService,
  ) {}

  async ver(u: AuthUser, agora = new Date()): Promise<AjustesNaTela> {
    exigirPresidente(u);
    const { em, ...a } = await lerAjustes(this.db, u.tenantId);
    const quem = await lerAdvogado(this.db, u.tenantId);
    return { ...a, diasDaLei: DIAS_DA_LEI, advogado: quem ? { nome: quem.escritorio } : null, avisa: await this.recebe.nosAjustes(u.tenantId), quando: em ? diaCurto(dataNoFuso(em), dataNoFuso(agora)) : null };
  }

  /** Só o que a pessoa mudou vem no corpo; o que não vem fica como está (V16). Quem salva por cima de outro recebe os de agora. */
  async salvar(u: AuthUser, d: SalvarAjustesDto, agora = new Date()): Promise<AjustesNaTela> {
    exigirPresidente(u);
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into dados_ajuste (tenant_id) values (${u.tenantId}::uuid) on conflict (tenant_id) do nothing`);
      await tx.execute(sql`select 1 from dados_ajuste where tenant_id = ${u.tenantId}::uuid for update`);
      const antes = await lerAjustes(tx, u.tenantId);
      const novo: OsAjustes = {
        porOnde: d.porOnde ?? antes.porOnde, email: d.email === undefined ? antes.email : d.email.trim() || null,
        oferecerCardapio: d.oferecerCardapio ?? antes.oferecerCardapio, folgaDias: d.folgaDias ?? antes.folgaDias,
        guardaImagemDias: d.guardaImagemDias ?? antes.guardaImagemDias, perguntarMeses: d.perguntarMeses ?? antes.perguntarMeses, gerenteCameras: d.gerenteCameras ?? antes.gerenteCameras,
      };
      const mudou = CAMPOS.filter((k) => novo[k] !== antes[k]);
      // O toque repetido chega com tudo já como ele pediu: não há o que gravar, nem o que recusar.
      if (!mudou.length) return;
      if (antes.versao !== d.versao) throw conflito(TEXTOS.ajustesMudaram, 'MUDOU', { versao: antes.versao });
      if (novo.porOnde !== 'whatsapp' && !novo.email) recusar(TEXTOS.faltaOEmail, 'FALTA_O_EMAIL');
      await tx.execute(sql`
        update dados_ajuste set por_onde = ${novo.porOnde}, email = ${novo.email}, oferecer_cardapio = ${novo.oferecerCardapio}, folga_dias = ${novo.folgaDias},
               guarda_imagem_dias = ${novo.guardaImagemDias}, perguntar_meses = ${novo.perguntarMeses}, gerente_cameras = ${novo.gerenteCameras}, versao = versao + 1,
               quem_id = ${u.colaboradorId}::uuid, quem_nome = ${nomeDoAutor(u)}, updated_at = now()
         where tenant_id = ${u.tenantId}::uuid`);
      await this.vez.trilha(tx, u, 'dados.ajustes', null, Object.fromEntries(mudou.map((k) => [k, k === 'email' ? { mudou: true } : { de: antes[k], para: novo[k] }])));
    });
    return this.ver(u, agora);
  }
}
