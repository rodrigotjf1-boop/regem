import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { contasConferidasLigada } from '../../../common/contas-conferidas';
import { ehFotoDaEmpresa } from '../../../common/foto-da-empresa';
import { ehDia } from '../../../common/regras-escala';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { quemFaz } from '../../contas-a-pagar/contas.comum';
import { FornecedorRecebeService } from '../../contas-a-pagar/fornecedor-recebe.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { FornecedorService } from '../../fornecedor/fornecedor.service';
import { somarDias } from '../../perfil-cliente/calendario-regra';
import { VencimentoRegrasService } from '../../vencimento-regras/vencimento-regras.service';
import { lerAjuste } from '../compras-ajustes.service';
import { ComprasPinService, faltaPin } from '../compras-pin.service';
import {
  agoraNaLoja, conflito, exigirLigada, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, naVezDaEmpresa, naVezDaLoja, recusa, UUID, veValores,
  type Executor, type Loja,
} from '../compras-prontas.comum';
import { ContatoDto, FichaDto, LicencaDto, RecadoDto, TirarLicencaDto } from '../dto/fornecedores.dto';
import { lerCanais, lerVias } from '../envio/canais';
import { porOndeVai, type MandarPor } from '../envio/envio';
import { lerEnvio, lerQuemRecebe, type QuemRecebe } from '../envio/envio.banco';
import { envioNaTela, type EnvioNaTela } from '../envio/envio.telas';
import { oQueImpede, paraOnde, paraQuem } from '../envio/envio.textos';
import { EnviosService } from '../envio/envios.service';
import { lerOQueVendem } from '../insumos-da-loja.leitura';
import { quemE } from '../rascunhos.banco';
import { gravarRecado, type Recado } from './diferencas.banco';
import { DiferencasService } from './diferencas.service';
import { lerEntregas } from './entregas.leitura';
import { DIAS_OLHADOS } from './fornecedor';
import type { AvisoDaTroca } from './fornecedor.textos';
import { lerAsDiferentes, lerFornecedores, lerRecados, type FornecedorLido } from './fornecedores.leitura';
import { acoesDoFornecedor, listaNaTela, naGaveta, olhar, type Acao, type FornecedorNaGaveta, type ListaDeFornecedores, type Vista } from './fornecedores.telas';

/** A licença sanitária vale por anos, nunca por décadas: longe disso, o ano foi digitado errado. */
const ANOS_PARA_TRAS = 10;
const ANOS_PARA_A_FRENTE = 20;

type Contato = { contato: string | null; telefone: string | null; email: string | null };
type Campo = 'nome' | 'telefone' | 'email';
const digitos = (t: string | null): string => (t ?? '').replace(/\D/g, '');
const minusculo = (t: string | null): string => (t ?? '').trim().toLowerCase();
const mesmoEndereco = (a: Omit<Contato, 'contato'>, b: Omit<Contato, 'contato'>): boolean => digitos(a.telefone) === digitos(b.telefone) && minusculo(a.email) === minusculo(b.email);

/** O que a pessoa olhava não é mais o que vale. A gaveta de agora se monta depois do rollback. */
class MudouNoMeio extends Error {
  constructor(readonly code: 'FICHA_MUDOU' | 'LICENCA_MUDOU' | 'FORNECEDOR_MUDOU' | 'NAO_CABE') {
    super(code);
  }
}
const O_QUE_MUDOU: Readonly<Record<MudouNoMeio['code'], string>> = {
  FICHA_MUDOU: 'Outra pessoa mudou isto enquanto você olhava. Confira como está agora e salve de novo.',
  LICENCA_MUDOU: 'Outra pessoa guardou ou tirou uma licença dele enquanto você olhava. Confira a de agora.',
  FORNECEDOR_MUDOU: 'O cadastro deste fornecedor mudou enquanto você olhava. Confira como ele está agora e tente de novo.',
  NAO_CABE: 'Isto não se pede mais a ele. Confira a situação de agora.',
};

/** Os do mesmo fornecedor juntos, na ordem em que vieram. */
function porFornecedor<T extends { fornecedorId: string }>(lidos: readonly T[]): Map<string, T[]> {
  const mapa = new Map<string, T[]>();
  for (const l of lidos) mapa.set(l.fornecedorId, [...(mapa.get(l.fornecedorId) ?? []), l]);
  return mapa;
}

/**
 * O FORNECEDOR EM CADASTROS (CF-13 a CF-15): como ele entrega, a licença sanitária, por que a loja compra dele e o contato para onde vão os pedidos.
 *
 * O atraso só conta a entrega lançada no mesmo dia, e a tela diz a hora combinada e a de cada uma. A licença avisa e nunca trava a compra. O contato só o
 * presidente muda, na tela e com o PIN, e o contato antigo recebe um aviso: nada do que chega por mensagem passa por aqui.
 */
@Injectable()
export class FornecedoresDasComprasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: ComprasPinService,
    private readonly diferencas: DiferencasService,
    private readonly envios: EnviosService,
    private readonly cadastro: FornecedorService,
    private readonly regras: VencimentoRegrasService,
    /** Só na nuvem, e só vale com a conferência de contas ligada: o contato de lá é por onde se confirma uma cobrança. */
    @Optional() private readonly contas?: FornecedorRecebeService,
  ) {}

  // ─── Olhar ─────────────────────────────────────────────────────────────────

  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<ListaDeFornecedores> {
    exigirLigada();
    const lojas = await exigirLojas(this.db, u, unidade);
    await this.diferencas.porEmDia(u.tenantId, lojas, agora);
    return listaNaTela(await this.vistas(this.db, u.tenantId, lojas, agora), lojas[0].fuso);
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<FornecedorNaGaveta> {
    exigirLigada();
    const lojas = await exigirLojas(this.db, u, unidade);
    await this.diferencas.porEmDia(u.tenantId, lojas, agora);
    return this.gaveta(u, lojas, id, agora);
  }

  /** Os que costumam atrasar nesta loja e têm hora combinada, para o aviso da véspera. */
  async queAtrasam(tenantId: string, loja: Loja, agora = new Date()): Promise<Vista[]> {
    exigirLigada();
    return (await this.vistas(this.db, tenantId, [loja], agora)).filter((v) => v.situacoes.includes('atrasa') && !!v.f.entrega?.entregaAs);
  }

  /** Os que entregaram nestes meses e têm a licença guardada a vencer, ou vencida, para o aviso. Com "Pedir a licença" desligado, nenhum. */
  async comLicencaVencendo(tenantId: string, lojas: readonly Loja[], agora = new Date()): Promise<Vista[]> {
    exigirLigada();
    return (await this.vistas(this.db, tenantId, lojas, agora)).filter((v) => v.situacoes.includes('licenca') && !!v.licenca.validade && v.entregas.length > 0);
  }

  // ─── A ficha: se é alimento, e por que a loja compra dele ──────────────────

  async mudarFicha(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<FornecedorNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(FichaDto, corpo);
    if (d.vende === undefined && d.criterio === undefined) throw recusa('Diga o que muda.', 'CORPO_INVALIDO');
    const lojas = await exigirLojas(this.db, u, unidade);
    const mudou = await this.comAGavetaDeAgora(u, lojas, id, agora, () =>
      naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        const f = await this.exigir(tx, u.tenantId, id);
        const alimento = d.vende === undefined ? f.alimento : d.vende === 'alimento' ? ('sim' as const) : ('nao' as const);
        const criterio = d.criterio === undefined ? f.criterio : d.criterio.trim() || null;
        const campos = [...(alimento === f.alimento ? [] : ['vende']), ...(criterio === f.criterio ? [] : ['criterio'])];
        if (!campos.length) return null;
        if (f.fichaVersao !== d.versao) throw new MudouNoMeio('FICHA_MUDOU');
        // Só a ficha: os dias de entrega e o aceite têm a versão e o autor deles.
        await tx.execute(sql`
          insert into compra_fornecedor as x (fornecedor_id, tenant_id, dias, versao, vende, criterio, ficha_versao)
          values (${id}::uuid, ${u.tenantId}::uuid, '{}'::smallint[], 0, ${alimento === null ? null : alimento === 'sim' ? 'alimento' : 'outro'}::text, ${criterio}::text, 1)
          on conflict (fornecedor_id) do update set vende = excluded.vende, criterio = excluded.criterio, ficha_versao = x.ficha_versao + 1`);
        return { campos, ...(campos.includes('vende') ? { vende: d.vende } : {}) };
      }),
    );
    if (mudou) await this.anotar(u, 'mudou_ficha_do_fornecedor', id, mudou);
    return this.gaveta(u, lojas, id, agora);
  }

  // ─── A licença sanitária ───────────────────────────────────────────────────

  async guardarLicenca(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<FornecedorNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(LicencaDto, corpo);
    if (!ehFotoDaEmpresa(d.foto, u.tenantId)) throw recusa('Esta foto não foi enviada pelo Regem. Tire ou escolha outra.', 'FOTO_INVALIDA');
    const lojas = await exigirLojas(this.db, u, unidade);
    const { dia: hoje } = agoraNaLoja(lojas[0].fuso, agora);
    const longe = (anos: number): string => `${Number(hoje.slice(0, 4)) + anos}${hoje.slice(4)}`;
    if (d.validade !== null && (!ehDia(d.validade) || d.validade < longe(-ANOS_PARA_TRAS) || d.validade > longe(ANOS_PARA_A_FRENTE)))
      throw recusa('Confira o dia da validade.', 'VALIDADE_INVALIDA');
    const numero = d.numero?.trim() || null;

    const guardou = await this.comAGavetaDeAgora(u, lojas, id, agora, () =>
      naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        const { licenca } = await this.exigir(tx, u.tenantId, id);
        if (licenca && licenca.fotoRef === d.foto && licenca.numero === numero && licenca.validade === d.validade) return null;
        if ((licenca?.id ?? null) !== d.licencaVista) throw new MudouNoMeio('LICENCA_MUDOU');
        // Vale a mais nova: a que troca nasce depois da trocada, mesmo com o relógio deste servidor atrás do que guardou a outra.
        await tx.execute(sql`
          insert into compra_licenca (tenant_id, fornecedor_id, numero, validade, foto_ref, guardada_em, guardada_por)
          select ${u.tenantId}::uuid, ${id}::uuid, ${numero}::text, ${d.validade}::date, ${d.foto},
                 greatest(${agora.toISOString()}::timestamptz, max(l.guardada_em) + interval '1 millisecond'), ${u.colaboradorId ?? null}::uuid
            from compra_licenca l where l.tenant_id = ${u.tenantId}::uuid and l.fornecedor_id = ${id}::uuid`);
        return { validade: d.validade, trocou: !!licenca };
      }),
    );
    if (guardou) await this.anotar(u, 'guardou_licenca_do_fornecedor', id, guardou);
    return this.gaveta(u, lojas, id, agora);
  }

  /** A guardada por engano sai, e a de antes, se havia, volta a valer. */
  async tirarLicenca(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<FornecedorNaGaveta> {
    exigirLigada();
    const d = lerPelaPorta(TirarLicencaDto, corpo);
    const lojas = await exigirLojas(this.db, u, unidade);
    const tirou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      await this.exigir(tx, u.tenantId, id);
      const [l] = linhas(
        await tx.execute(sql`
          select tirada_em is not null as ja from compra_licenca
           where id = ${d.licencaId}::uuid and fornecedor_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`),
      );
      if (!l) throw naoAchei('Licença não encontrada.', 'LICENCA_NAO_ENCONTRADA');
      if (l.ja) return false;
      await tx.execute(sql`
        update compra_licenca set tirada_em = ${agora.toISOString()}::timestamptz, tirada_por = ${u.colaboradorId ?? null}::uuid
         where id = ${d.licencaId}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return true;
    });
    if (tirou) await this.anotar(u, 'tirou_licenca_do_fornecedor', id, {});
    return this.gaveta(u, lojas, id, agora);
  }

  // ─── Os recados: a licença e outra hora de entrega ─────────────────────────

  /**
   * O recado fica pronto como um rascunho numerado, e sai pelo caminho dos pedidos: o texto na frente da pessoa, o "enviar" e o número, e o PIN quando
   * o fornecedor é novo ou o contato mudou. A hora do cadastro não muda com a resposta dele: quem muda é a pessoa, em "Quando entrega".
   */
  async prepararRecado(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<{ id: string }> {
    exigirLigada();
    const d = lerPelaPorta(RecadoDto, corpo);
    if ((d.recado === 'hora') !== (d.pede !== undefined)) throw recusa('Diga a hora que você quer, só no pedido de outra hora.', 'DIGA_A_HORA');
    const lojas = await exigirLojas(this.db, u, unidade);
    const v = await this.um(this.db, u.tenantId, lojas, id, agora);
    const acao: Acao = d.recado === 'licenca' ? 'pedir_licenca' : 'pedir_hora';
    const dados = await this.comAGavetaDeAgora(u, lojas, id, agora, async () => {
      if (!acoesDoFornecedor(v, u).includes(acao)) throw new MudouNoMeio('NAO_CABE');
      return oQueORecadoLeva(v, d.recado, d.pede ?? null);
    });
    // A licença é uma para a empresa inteira, e o recado sai em nome de uma loja: a da última entrega dele.
    const loja = lojas.find((l) => l.id === v.entregas[v.entregas.length - 1]?.lojaId) ?? lojas[0];
    return { id: await naVezDaLoja(this.db, loja.id, (tx) => gravarRecado(tx, u.tenantId, loja.id, id, dados, agora, quemE(u))) };
  }

  // ─── O contato para onde vão os pedidos ────────────────────────────────────

  /**
   * Só o presidente, com o PIN (CF-14). Com a conferência das contas ligada, o mesmo contato passa a valer para confirmar uma cobrança, e a história de lá
   * guarda o de antes. Depois de gravado, o contato antigo recebe o aviso; o que não sai vira a frase que manda ligar para ele.
   */
  async mudarContato(
    u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date(),
  ): Promise<{ fornecedor: FornecedorNaGaveta; aviso: AvisoDaTroca | null }> {
    exigirLigada();
    exigirPresidente(u);
    const d = lerPelaPorta(ContatoDto, corpo);
    const novo: Contato = { contato: d.nome.trim() || null, telefone: d.telefone.trim() || null, email: d.email.trim() || null };
    const lojas = await exigirLojas(this.db, u, unidade);

    /** Nulo: já está como a pessoa pediu (a resposta de antes se perdeu, ou ela não mudou nada). */
    const mudanca = async (ex: Executor, travar: boolean): Promise<{ campos: Campo[]; antes: QuemRecebe; avisa: boolean } | null> => {
      const f = await this.exigir(ex, u.tenantId, id, travar);
      const valia = contasConferidasLigada() ? await this.exigirContas().contatoQueVale(ex, u.tenantId, id) : { telefone: f.telefone, email: f.email };
      const mudou = (campo: 'telefone' | 'email'): boolean => {
        const igual = campo === 'telefone' ? (a: string | null) => digitos(a) === digitos(novo.telefone) : (a: string | null) => minusculo(a) === minusculo(novo.email);
        return !igual(f[campo]) || !igual(valia[campo]);
      };
      const campos: Campo[] = [
        ...((f.contato ?? '').trim() === (novo.contato ?? '') ? [] : (['nome'] as const)),
        ...(mudou('telefone') ? (['telefone'] as const) : []), ...(mudou('email') ? (['email'] as const) : []),
      ];
      if (!campos.length) return null;
      if (f.versao !== d.versao) throw new MudouNoMeio('FORNECEDOR_MUDOU');
      const antes = (await lerQuemRecebe(ex, u.tenantId, [id])).get(id) as QuemRecebe;
      return { campos, antes: { ...antes, telefone: valia.telefone, email: valia.email }, avisa: !mesmoEndereco(valia, novo) && !!(valia.telefone || valia.email) };
    };

    const feito = await this.comAGavetaDeAgora(u, lojas, id, agora, async () => {
      if (!(await mudanca(this.db, false))) return null;
      if (!d.pin) throw faltaPin('Mudar o contato pede o seu PIN de aprovação.');
      await this.pin.conferir(u, 'contato', d.pin, ['presidente']);
      return repetirNoImpasse(() =>
        this.db.transaction(async (tx) => {
          const m = await mudanca(tx, true);
          if (!m) return null;
          if (contasConferidasLigada()) await this.exigirContas().guardarContato(tx, quemFaz(u), id, { telefone: novo.telefone, email: novo.email });
          await this.cadastro.mudarContato(tx as never, u.tenantId, id, novo);
          return m;
        }),
      );
    });
    if (feito) await this.anotar(u, 'mudou_contato_do_fornecedor', id, { campos: feito.campos });
    const aviso = feito?.avisa ? await this.envios.avisarOContatoDeAntes(u, lojas[0], feito.antes, agora) : null;
    return { fornecedor: await this.gaveta(u, lojas, id, agora), aviso };
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  /** Cada fornecedor com o que o banco diz dele nas lojas à vista. A licença e os recados são da empresa inteira. */
  private async vistas(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date, so?: string): Promise<Vista[]> {
    const { dia: hoje } = agoraNaLoja(lojas[0].fuso, agora);
    const desde = somarDias(hoje, -DIAS_OLHADOS);
    const { pedirLicenca } = await lerAjuste(ex, tenantId);
    const fornecedores = await lerFornecedores(ex, tenantId, so);
    if (!fornecedores.length) return [];
    const itens = await lerOQueVendem(ex, tenantId, fornecedores.map((f) => f.id));
    const entregas = porFornecedor(await lerEntregas(ex, tenantId, lojas, { desde, ...(so ? { fornecedores: [so] } : {}) }));
    const diferentes = porFornecedor(await lerAsDiferentes(ex, tenantId, lojas.map((l) => l.id), desde, so));
    const recados = porFornecedor(await lerRecados(ex, tenantId, so));
    return fornecedores.map((f) =>
      olhar(
        { f, itens: itens.get(f.id) ?? [], entregas: entregas.get(f.id) ?? [], diferentes: diferentes.get(f.id) ?? [], recados: recados.get(f.id) ?? [] },
        { hoje, pedeLicenca: pedirLicenca },
      ),
    );
  }

  private async um(ex: Executor, tenantId: string, lojas: readonly Loja[], id: string, agora: Date): Promise<Vista> {
    const [v] = UUID.test(id) ? await this.vistas(ex, tenantId, lojas, agora, id) : [];
    if (!v) throw naoAcheiOFornecedor();
    return v;
  }

  private async exigir(ex: Executor, tenantId: string, id: string, travar = false): Promise<FornecedorLido> {
    const [f] = UUID.test(id) ? await lerFornecedores(ex, tenantId, id, travar) : [];
    if (!f) throw naoAcheiOFornecedor();
    return f;
  }

  /** Sempre fora da transação. */
  private async gaveta(u: AuthUser, lojas: readonly Loja[], id: string, agora: Date): Promise<FornecedorNaGaveta> {
    const { tenantId } = u;
    const v = await this.um(this.db, tenantId, lojas, id, agora);
    const { mandarPor } = await lerAjuste(this.db, tenantId);
    const lugares = await this.regras.lugaresDasLojas(tenantId, lojas.map((l) => l.id), []);
    const ufs = lojas.flatMap((l) => lugares.get(l.id)?.lugar?.uf ?? []);
    return naGaveta(v, {
      u, lojas, hoje: agoraNaLoja(lojas[0].fuso, agora).dia, uf: ufs.includes('SP') ? 'SP' : (ufs[0] ?? null),
      diferencas: await this.diferencas.doFornecedor(tenantId, lojas, id, agora),
      recebe: await this.porOndeRecebe(u, id, mandarPor),
      recados: { licenca: await this.recadoNaTela(u, lojas, v, 'licenca', agora), hora: await this.recadoNaTela(u, lojas, v, 'hora', agora) },
    });
  }

  /** Por onde o pedido vai hoje, se esta pessoa mandar. A supervisão não manda: a ela, o que falta para mandar não diz nada. */
  private async porOndeRecebe(u: AuthUser, id: string, mandarPor: MandarPor): Promise<Pick<FornecedorNaGaveta, 'recebePor' | 'semCanal'>> {
    const f = (await lerQuemRecebe(this.db, u.tenantId, [id])).get(id);
    if (!f) return { recebePor: null, semCanal: [] };
    const { email, whatsapp } = await lerVias(this.db, u.tenantId, await lerCanais(this.db, u), f);
    const { via, impede } = porOndeVai(mandarPor, email, whatsapp);
    return {
      recebePor: via ? { quem: paraQuem(via.canal, f.contato, f.nome), onde: paraOnde(via.canal, via.para, f.aceiteEm) } : null,
      semCanal: u.categoria === 'supervisao' ? [] : impede.map((i) => oQueImpede(i, false)),
    };
  }

  /** O último recado deste tipo, se a pessoa vê a loja que o mandou. */
  private async recadoNaTela(u: AuthUser, lojas: readonly Loja[], v: Vista, recado: Recado, agora: Date): Promise<EnvioNaTela | null> {
    const r = v.recados.find((x) => x.recado === recado);
    const loja = r && lojas.find((l) => l.id === r.lojaId);
    const e = loja ? await lerEnvio(this.db, u.tenantId, r.envioId) : null;
    return e ? envioNaTela(e, loja as Loja, agora, veValores(u)) : null;
  }

  private exigirContas(): FornecedorRecebeService {
    if (!this.contas) throw new Error('a conferência das contas está ligada, e o serviço dela não subiu');
    return this.contas;
  }

  private async comAGavetaDeAgora<T>(u: AuthUser, lojas: readonly Loja[], id: string, agora: Date, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof MudouNoMeio) throw conflito(O_QUE_MUDOU[e.code], e.code, { fornecedor: await this.gaveta(u, lojas, id, agora) });
      throw e;
    }
  }

  /** Sem o contato e sem o que a pessoa escreveu: a auditoria diz quem mudou o quê. */
  private anotar(u: AuthUser, acao: string, id: string, detalhe: Record<string, unknown>): Promise<void> {
    return this.auditoria.registrar(naAuditoria(u, acao, detalhe, 'fornecedor', id));
  }
}

const naoAcheiOFornecedor = () => naoAchei('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');

/** O que o texto diz: a licença que a loja tem, ou o combinado e a hora que ela quer. */
function oQueORecadoLeva(v: Vista, recado: 'licenca' | 'hora', pede: string | null): { recado: Recado } & Record<string, unknown> {
  if (recado === 'licenca') {
    const { situacao, validade } = v.licenca;
    return { recado, venceEm: situacao === 'nao_mandou' ? null : validade, ...(situacao === 'venceu' ? { venceu: true } : {}) };
  }
  if (pede === v.f.entrega?.entregaAs) throw recusa('Escolha uma hora diferente da combinada.', 'HORA_IGUAL');
  return { recado, combinado: v.f.entrega, pede };
}
