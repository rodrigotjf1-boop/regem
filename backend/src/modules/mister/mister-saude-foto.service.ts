import { createHash } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { ACOES_DO_ACIDENTE, TEXTOS_DA_SAUDE_NO_MISTER, veASaude } from './mister-acoes-saude';
import { MisterEntradaService, type MidiaDoMister, type QuemMandou, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import type { RespostaDoLeitor } from './mister-leitor.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import {
  botoesDaFoto, falaDeOutraCoisa, FOTOS_NA_ESPERA, lerBotaoDaFoto, MIN_ESPERANDO_A_FOTO, NOTA_DA_FOTO, perguntaDaFoto, PREFIXO_DA_FOTO, TEXTOS_DA_FOTO as T, type FotoNaEspera,
} from './mister-saude-foto';
import { noEndereco, servicoDaSaude } from './mister-saude.service';
import type { Resposta } from './mister.regras';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const DAS_FICHAS = sql`procedimento in (${sql.join(ACOES_DO_ACIDENTE.map((a) => sql`${a}`), sql`, `)}) and situacao = 'feita' and parametros ? 'casoId'`;

/** A ficha em que a pessoa mexeu pela conversa: a proposta já feita, que guarda só de qual caso ela é e as fotos que esperam o toque. */
interface FichaDaConversa {
  id: string;
  tenantId: string;
  colaboradorId: string;
  loja: string;
  caso: string;
  fotos: FotoNaEspera[];
}

/**
 * A FOTO DO LUGAR, PELO WHATSAPP (fase SS4; as regras e os textos em `mister-saude-foto.ts`). `chegou` roda antes da leitura das fotos: enquanto a conversa é sobre
 * uma ficha, nenhuma IA vê o que a pessoa manda. Do arquivo fica só o número dele no WhatsApp, na proposta da ficha; no toque ele é pego de novo e guardado pelo
 * serviço da tela, com as recusas dela.
 */
@Injectable()
export class MisterSaudeFotoService implements OnModuleInit {
  private readonly logger = new Logger('MisterSaudeFoto');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_FOTO, (id, quem) => this.tocou(id, quem));
  }

  /** A foto que chegou é da ficha de que se falava? Pergunta, e guarda só no toque. Nulo: não é com ela, e a foto segue o caminho de sempre. Nunca lança. */
  async chegou(quem: QuemMandou, midia: MidiaDoMister): Promise<RespostaDoLeitor> {
    const area = servicoDaSaude(this.moduleRef);
    if (!area || midia.tipo !== 'imagem' || falaDeOutraCoisa(midia.legenda)) return null;
    let espera = false;
    try {
      const f = await this.aDeAgora(quem);
      const e = f && (await this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone));
      const deQuem = e && veASaude(e) ? await area.deQuemEAFicha(aPessoa(e), f.loja, f.caso) : null;
      if (!f || !e || !deQuem) return null;
      espera = true;
      const bytes = (await this.numero.baixarMidia(midia.id).catch(() => null))?.buffer;
      if (!bytes?.length) return await this.dizer(quem.telefone, { texto: T.naoChegou });
      const qual = await this.esperar(f, { midia: midia.id, sha256: sha256(bytes) });
      if (qual === null) return await this.dizer(quem.telefone, { texto: T.demais });
      await this.dizer(quem.telefone, { texto: perguntaDaFoto(e.pinPendente ? null : deQuem), botoes: botoesDaFoto(f.id, qual) }, {
        tenantId: quem.tenantId, unidadeId: f.loja, colaboradorId: quem.colaboradorId, tipo: 'resposta', texto: perguntaDaFoto(null),
      });
      return midia.legenda?.trim() && !midia.encaminhada ? NOTA_DA_FOTO : 'tratada';
    } catch (err) {
      if (semTabela(err)) return null;
      this.logger.error(`a foto da ficha de um acidente não foi tratada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      // Sem saber se ela era da ficha, segue o caminho de sempre. Sabendo, não vai a mais ninguém.
      return espera ? this.dizer(quem.telefone, { texto: T.falhou }) : null;
    }
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaFoto(botaoId);
    const f = b && (await this.daProposta(b.proposta, quem));
    if (!b || !f) return false;
    try {
      await (b.guardar ? this.guardar(f, b.qual, quem) : this.outraCoisa(f, quem));
    } catch (err) {
      const recusa = err instanceof HttpException && err.getStatus() < 500;
      if (!recusa) this.logger.error(`a foto da ficha de um acidente não foi guardada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      await this.dizer(quem.telefone, { texto: recusa ? mensagemDe(err) : T.falhou });
    }
    return true;
  }

  private async guardar(f: FichaDaConversa, qual: number, quem: QuemTocou): Promise<void> {
    const dizer = async (texto: string): Promise<void> => void (await this.dizer(quem.telefone, { texto }));
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return dizer(TEXTOS_DA_SAUDE_NO_MISTER.indisponivel);
    if (quem.wamid && (await this.propostas.sessaoPendente(f.tenantId, f.colaboradorId, quem.telefone))) return;
    const e = await this.ferramentas.escopoDaTela(f.tenantId, f.colaboradorId);
    if (!e || !veASaude(e)) return dizer(T.semAcesso);
    const foto = f.fotos[qual];
    if (!foto) return dizer(T.naoEspera);
    const bytes = (await this.numero.baixarMidia(foto.midia).catch(() => null))?.buffer;
    if (!bytes?.length || sha256(bytes) !== foto.sha256) return dizer(T.naoChegou);
    return dizer(await area.guardarFoto(aPessoa(e), f.loja, f.caso, bytes, noEndereco));
  }

  /** "Não é do caso": as próximas fotos desta conversa também não são. */
  private async outraCoisa(f: FichaDaConversa, quem: QuemTocou): Promise<void> {
    await this.db.execute(sql`
      update mister_proposta set parametros = parametros || '{"semFoto": true}'::jsonb
       where tenant_id = ${f.tenantId}::uuid and ${DAS_FICHAS} and parametros ->> 'colaboradorId' = ${f.colaboradorId} and parametros ->> 'casoId' = ${f.caso}`);
    await this.dizer(quem.telefone, { texto: T.outraCoisa });
  }

  // ─── A ficha de que se falava ──────────────────────────────────────────────

  private async aDeAgora(q: { tenantId: string; colaboradorId: string }): Promise<FichaDaConversa | null> {
    const [f] = await this.fichas(sql`
      tenant_id = ${q.tenantId}::uuid and parametros ->> 'colaboradorId' = ${q.colaboradorId} and concluida_em > clock_timestamp() - make_interval(mins => ${MIN_ESPERANDO_A_FOTO}::int)
      and not parametros ? 'semFoto'`);
    return f ?? null;
  }
  /** A do botão, se quem tocou é quem mexeu nela. */
  private async daProposta(id: string, quem: QuemTocou): Promise<FichaDaConversa | null> {
    const [f] = quem.vinculos.length ? await this.fichas(sql`id = ${id}::uuid`) : [];
    return f && quem.vinculos.some((v) => v.tenantId === f.tenantId && v.colaboradorId === f.colaboradorId) ? f : null;
  }
  private async fichas(quais: ReturnType<typeof sql>): Promise<FichaDaConversa[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", parametros ->> 'colaboradorId' as "colaboradorId", unidade_id::text as loja, parametros ->> 'casoId' as caso,
               coalesce(parametros -> 'fotos', '[]'::jsonb) as fotos
          from mister_proposta where ${DAS_FICHAS} and unidade_id is not null and ${quais}
         order by concluida_em desc limit 1`),
    );
    return lidas as unknown as FichaDaConversa[];
  }

  /** A posição dela na espera. Nula: já há fotos demais. */
  private async esperar(f: FichaDaConversa, foto: FotoNaEspera): Promise<number | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros || jsonb_build_object('fotos', coalesce(parametros -> 'fotos', '[]'::jsonb) || ${JSON.stringify(foto)}::jsonb)
         where id = ${f.id}::uuid and jsonb_array_length(coalesce(parametros -> 'fotos', '[]'::jsonb)) < ${FOTOS_NA_ESPERA}::int
        returning jsonb_array_length(parametros -> 'fotos') as quantas`),
    );
    return l ? Number(l.quantas) - 1 : null;
  }

  private async dizer(telefone: string, resposta: Resposta, guardar?: Parameters<MisterNumeroService['enviar']>[2]): Promise<'tratada'> {
    try {
      await this.numero.enviar(telefone, resposta, guardar);
    } catch (err) {
      this.logger.warn(`a resposta à foto da ficha de um acidente não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return 'tratada';
  }
}
