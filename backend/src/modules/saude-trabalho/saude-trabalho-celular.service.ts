import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { canalDoTrabalhador, type CanalDaLoja } from '../convocacao/canal-do-trabalhador';
import { MODELO_DO_AVISO_DA_CONVOCACAO } from '../convocacao/convocacao.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { mandarAoTrabalhador, type EnvioAoTrabalhador } from '../convocacao/envio-ao-trabalhador';
import { criarLinksDoTrabalhador, hashDoCodigo, linkDoTrabalhador, lojaParaOTrabalhador } from '../convocacao/link-do-trabalhador';
import { variaveisDoAvisoDaConvocacao } from '../convocacao/textos';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { SoOToqueDto } from './dto/saude-trabalho.dto';
import { mesmoToque, naPessoa, pedidoUsado, quemTrabalha } from './gravacao-na-pessoa';
import { avisoNoModelo, avisoParaOCelular, coisasDaMensagem, comoFoiOEnvio, jaPediAgora, naoSaiuComCerteza, textoParaOCelular, type ComoFoiOEnvio } from './para-confirmar';
import { esperaPorEla, osDeAgora, type GavetaDaPessoa } from './pessoa-na-tela';
import { LICAO_DE_HOJE } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, quemFaz, type Executor } from './saude-trabalho.comum';
import type { PessoaLida } from './saude-trabalho.leitura';
import { abrirPessoa } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MANDAR PARA O CELULAR DA PESSOA o texto do extintor e o que falta ela confirmar, pelo WhatsApp oficial da loja: o mesmo caminho, o mesmo
// link e a mesma página da convocação. Só quando alguém toca: anotar um treino ou uma entrega não manda nada sozinho.
//
// O link abre a página dela sem senha, e por isso nunca volta na resposta: quem pediu fica sabendo se saiu ou por que não saiu. A mensagem
// vai depois do commit, e o resultado dela nunca desfaz o que foi gravado (V167).

/** De uma mensagem à outra, para a mesma pessoa. O toque repetido não manda duas. */
const MINUTOS_ENTRE_DUAS = 2;
/** Do erro, só o nome: a frase dele traz os valores da consulta. */
const oErro = (e: any): string => String(e?.code ?? e?.cause?.code ?? e?.name ?? 'erro').slice(0, 60);

export interface Mandado extends ComoFoiOEnvio {
  gaveta: GavetaDaPessoa | null;
}

/** O que sai da transação para a mensagem. */
interface ParaMandar {
  id: string;
  nome: string;
  loja: string | null;
  telefone: string;
  coisas: string[];
  /** Nulo: não há para onde mandar, ou já se pediu uma agora há pouco. */
  codigo: string | null;
  jaPediu: boolean;
}

@Injectable()
export class SaudeTrabalhoCelularService {
  private readonly log = new Logger('SaudeTrabalhoCelular');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly cloud: WhatsappCloudService,
  ) {}

  /** O texto do extintor, para ela ler e confirmar. Se já há um esperando, só chama de novo. */
  async extintor(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Mandado> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { pedido } = lerPelaPorta(SoOToqueDto, corpo);
    return this.naPessoaEMandar(u, unidade, pessoa, agora, async (tx, x, id) => {
      const repetida = await mesmoToque(tx, u, 'sst_treino', id, pedido, { como: 'leitura', treino: 'extintor' });
      const { feito, aLer } = osDeAgora(x.treinos, 'extintor');
      if (aLer?.licao === LICAO_DE_HOJE) return;
      if (repetida) throw pedidoUsado();
      if (feito?.como === 'leitura' && feito.dia === x.loja.hoje) throw conflito(`${x.p.nome} já leu hoje.`, 'LEU_HOJE');
      const quem = quemFaz(u);
      // O que ela ia ler tinha outro texto: sai, com quem mandou o novo.
      if (aLer)
        await tx.execute(sql`
          update sst_treino set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome}
           where id = ${aLer.id}::uuid and tenant_id = ${u.tenantId}::uuid and confirmado_em is null and desfeito_em is null`);
      await tx.execute(sql`
        insert into sst_treino (tenant_id, colaborador_id, treino, como, licao, pedido, anotado_por, anotado_por_nome)
        values (${u.tenantId}::uuid, ${id}::uuid, 'extintor', 'leitura', ${LICAO_DE_HOJE}::smallint, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome})`);
      await anotar(this.auditoria, tx, u, 'extintor', { pessoa: x.p.nome }, { colaboradorId: id, unidadeId: x.loja.id });
    });
  }

  /** Tudo o que espera por ela, numa mensagem só. */
  async pedir(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<Mandado> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return this.naPessoaEMandar(u, unidade, pessoa, agora, async () => {});
  }

  /** `fazer` muda o que precisa mudar; daí sai a mensagem com tudo o que ficou esperando a pessoa. */
  private async naPessoaEMandar(
    u: AuthUser, unidade: string | null, pessoa: string, agora: Date, fazer: (tx: Executor, x: PessoaLida, id: string) => Promise<void>,
  ): Promise<Mandado> {
    const saida: { m: ParaMandar | null } = { m: null };
    const { gaveta } = await naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      await fazer(tx, quemTrabalha(a), id);
      const { e, x } = await abrirPessoa(tx, u, unidade, id, agora);
      const coisas = x ? coisasDaMensagem(esperaPorEla(x, e.ajustes.confirma)) : [];
      if (!x || !coisas.length) throw conflito(`Nada espera ${(x ?? a.x)!.p.nome} confirmar no celular.`, 'NADA_ESPERA');
      saida.m = await this.preparar(tx, u.tenantId, x, coisas);
      return { feito: '' };
    });
    const m = saida.m!;
    if (m.jaPediu) return { ...jaPediAgora(m.nome), gaveta };
    const envio = await this.mandar(u.tenantId, m);
    if (m.codigo && naoSaiuComCerteza(envio.resultado)) await this.esquecerOLink(u.tenantId, m.codigo);
    if (envio.resultado === 'enviado') await this.anotarQueSaiu(u, m);
    return { ...comoFoiOEnvio(m.nome, envio), gaveta };
  }

  /** O telefone do cadastro e o link dela, um por mensagem. Tudo na vez da empresa: dois toques juntos fazem um link só. */
  private async preparar(tx: Executor, tenantId: string, x: PessoaLida, coisas: string[]): Promise<ParaMandar> {
    const { id, nome } = x.p;
    const [l] = linhas(
      await tx.execute(sql`
        select coalesce(c.telefone, '') as telefone,
               exists (select 1 from trabalhador_link k where k.tenant_id = c.tenant_id and k.colaborador_id = c.id
                          and k.criado_em > clock_timestamp() - make_interval(mins => ${MINUTOS_ENTRE_DUAS}::int)) as ja_pediu
          from colaborador c where c.id = ${id}::uuid and c.tenant_id = ${tenantId}::uuid`),
    );
    const codigo =
      l.ja_pediu || !x.temTelefone ? null : (await criarLinksDoTrabalhador(tx, { tenantId, unidadeId: x.loja.id, colaboradorIds: [id] })).get(id)!;
    return { id, nome, loja: x.loja.id, telefone: l.telefone, coisas, codigo, jaPediu: l.ja_pediu };
  }

  /** Depois do commit. Nunca lança: o que deu errado vira a frase de quem pediu. */
  private async mandar(tenantId: string, m: ParaMandar): Promise<Pick<EnvioAoTrabalhador, 'resultado' | 'porque'>> {
    if (!m.codigo) return { resultado: 'sem_telefone', porque: null };
    const canal = await canalDoTrabalhador(this.db, tenantId, MODELO_DO_AVISO_DA_CONVOCACAO).catch((e: any): CanalDaLoja | null => {
      this.log.warn(`o WhatsApp da loja não foi lido: ${oErro(e)}`);
      return null;
    });
    if (!canal) return { resultado: 'falhou', porque: null };
    const loja = await lojaParaOTrabalhador(this.db, tenantId, m.loja).catch(() => 'A loja');
    const aviso = avisoParaOCelular(m.nome, m.coisas);
    const envio = await mandarAoTrabalhador(
      this.db, this.cloud, tenantId, canal,
      {
        telefone: m.telefone, texto: textoParaOCelular(loja, aviso, linkDoTrabalhador(m.codigo)),
        modelo: { nome: MODELO_DO_AVISO_DA_CONVOCACAO, variaveis: variaveisDoAvisoDaConvocacao(loja, avisoNoModelo(aviso)), payloads: [], urlSufixo: m.codigo },
        // O endereço pronto para abrir no WhatsApp de quem pediu não é usado: levaria o link dela.
        partes: [],
      },
      this.log,
    );
    // A loja na API oficial ainda sem o modelo: pede à Meta, para a próxima.
    if (canal.tipo === 'cloud' && (!canal.modelo || canal.modelo === 'rascunho'))
      await this.cloud.garantirModeloUtilidade(tenantId, MODELO_DO_AVISO_DA_CONVOCACAO).catch((e: any) => this.log.warn(`o modelo não foi pedido à Meta: ${oErro(e)}`));
    return envio;
  }

  /** Ninguém recebeu este link: sai, e dá para mandar de novo sem esperar. */
  private async esquecerOLink(tenantId: string, codigo: string): Promise<void> {
    await this.db
      .execute(sql`delete from trabalhador_link where tenant_id = ${tenantId}::uuid and codigo_hash = ${hashDoCodigo(codigo)} and usado_em is null`)
      .catch((e: any) => this.log.warn(`o link que não saiu não foi apagado: ${oErro(e)}`));
  }

  private async anotarQueSaiu(u: AuthUser, m: ParaMandar): Promise<void> {
    await this.db
      .transaction((tx) => anotar(this.auditoria, tx, u, 'pedir', { pessoa: m.nome, itens: m.coisas.join(', ') }, { colaboradorId: m.id, unidadeId: m.loja }))
      .catch((e: any) => this.log.warn(`a mensagem saiu, e a trilha não guardou: ${oErro(e)}`));
  }
}
