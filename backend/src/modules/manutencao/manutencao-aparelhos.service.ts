import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehTipoDeEquipamento, relogioDaLoja } from '../cozinha/cozinha-contas';
import type { ProprioDoEquipamento } from '../cozinha/cozinha-dados';
import { acertarRotinas, SEM_ESCOLHA_PROPRIA } from '../cozinha/cozinha-rotina';
import { diaCurto, diaDito } from '../cozinha/cozinha-textos';
import type { AparelhoMudadoDto, AparelhoNovoDto, MudarDeLojaDto, ParadaDto } from './dto/manutencao.dto';
import { MARCA_ATE, SERIE_ATE } from './etiqueta-lida';
import { registrosQueValem, ultimaVez } from './manutencao-contas';
import { type AparelhoLido, lerAparelhos, lerRegistros, lerServicos } from './manutencao-dados';
import { ManutencaoPrazosService, prazosOferecidos, SEM_PRAZO } from './manutencao-prazos.service';
import {
  anotarNaTrilha,
  conferirDia,
  conferirNome,
  conflito,
  cortar,
  type CozinhaMudou,
  EVENTO_DA_COZINHA,
  type Executor,
  exigirQuemMuda,
  fotoDaEmpresa,
  type Gravado,
  instante,
  linhas,
  lojaDaEscrita,
  lojaDaLinha,
  lojasVisiveis,
  naoAchei,
  naoAcheiOAparelho,
  outraNoLugar,
  proibido,
  recusar,
  TEXTOS,
  travarALoja,
} from './manutencao.comum';
import { pedePotencia, servicoDaChave } from './prazos-sugeridos';

/** Quantas anotações de cada serviço se leem para achar a última vez. */
const PARA_A_ULTIMA_VEZ = 60;

/** O que a pessoa escreve no cadastro. */
type Ficha = Pick<AparelhoLido, 'nome' | 'tipo' | 'emUso' | 'marcaModelo' | 'serie' | 'compradoEm' | 'garantiaMeses' | 'btu' | 'etiquetaRef'>;
const CAMPOS = ['nome', 'tipo', 'emUso', 'marcaModelo', 'serie', 'compradoEm', 'garantiaMeses', 'btu', 'etiquetaRef'] as const satisfies readonly (keyof Ficha)[];
const EM_BRANCO = { emUso: true, marcaModelo: null, serie: null, compradoEm: null, garantiaMeses: null, btu: null, etiquetaRef: null } as const;

const daCozinha = (a: Pick<Ficha, 'tipo'>): boolean => ehTipoDeEquipamento(a.tipo);

/** A ficha com o que veio: ausente fica como estava, nulo tira. */
function fichaDepois(antes: Ficha, dto: Partial<Omit<AparelhoMudadoDto, 'versao'>>, hoje: string, tenantId: string): Ficha {
  const texto = (novo: string | null | undefined, velho: string | null, ate: number) => (novo === undefined ? velho : novo === null ? null : cortar(novo, ate));
  const tipo = dto.tipo ?? antes.tipo;
  if (dto.compradoEm) conferirDia(dto.compradoEm, hoje);
  if (dto.btu && !pedePotencia(tipo)) recusar('A potência em BTU/h é só do ar-condicionado.', 'POTENCIA_SEM_LUGAR');
  return {
    nome: dto.nome === undefined ? antes.nome : cortar(dto.nome, 60),
    tipo,
    emUso: dto.emUso ?? antes.emUso,
    marcaModelo: texto(dto.marcaModelo, antes.marcaModelo, MARCA_ATE),
    serie: texto(dto.serie, antes.serie, SERIE_ATE),
    compradoEm: dto.compradoEm === undefined ? antes.compradoEm : dto.compradoEm,
    garantiaMeses: dto.garantiaMeses === undefined ? antes.garantiaMeses : dto.garantiaMeses,
    btu: !pedePotencia(tipo) ? null : dto.btu === undefined ? antes.btu : dto.btu,
    etiquetaRef: dto.etiquetaRef === undefined ? antes.etiquetaRef : fotoDaEmpresa(dto.etiquetaRef, tenantId),
  };
}

/** A repetição do mesmo cadastro. Da foto, só se existe: a do servidor da loja troca de endereço quando sobe para a nuvem. */
const mesmaFicha = (a: Ficha, b: Ficha): boolean => CAMPOS.every((c) => (c === 'etiquetaRef' ? !a[c] === !b[c] : a[c] === b[c]));

/**
 * O CADASTRO DOS APARELHOS, pela manutenção. A linha é a mesma da cozinha (um cadastro só): quem é de um dos quatro tipos dela e entra,
 * sai, volta ou troca de tipo por aqui acerta a rotina das medidas na mesma transação — senão uma hora de medir ficaria em branco na
 * planilha. Mudar é do gerente da loja e do presidente; dizer que parou ou voltou é de quem está na loja com a permissão da manutenção.
 */
@Injectable()
export class ManutencaoAparelhosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly eventos: EventEmitter2,
    private readonly prazos: ManutencaoPrazosService,
  ) {}

  private cozinhaMudou(tenantId: string, unidadeId: string): void {
    this.eventos.emit(EVENTO_DA_COZINHA, { tenantId, unidadeId } satisfies CozinhaMudou);
  }

  private acertar(tx: Executor, u: AuthUser, lojaId: string, agora: number, proprios?: ReadonlyMap<string, ProprioDoEquipamento>): Promise<number> {
    return acertarRotinas(tx, { tenantId: u.tenantId, lojaId, agora, quem: { id: u.colaboradorId, nome: u.nome ?? null }, proprios });
  }

  // ───────────────────────────────────────────── cadastrar e mudar ──────────────────────────────

  async incluir(u: AuthUser, unidade: string | null, dto: AparelhoNovoDto, agora = Date.now()): Promise<Gravado> {
    exigirQuemMuda(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const id = dto.id.toLowerCase();
    const nova = fichaDepois({ ...EM_BRANCO, nome: dto.nome, tipo: dto.tipo }, dto, relogioDaLoja(loja.fuso).dia(agora), u.tenantId);
    const repetido = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const [ja] = await lerAparelhos(tx, u.tenantId, [loja.id], { id });
        if (ja && mesmaFicha(ja, nova)) return true;
        if (ja) throw outraNoLugar('APARELHO_JA_CADASTRADO');
        await conferirNome(tx, u.tenantId, loja.id, nova.nome, id);
        const criado = linhas(
          await tx.execute(sql`
            insert into aparelho (id, tenant_id, unidade_id, nome, tipo, em_uso, marca_modelo, serie, comprado_em, garantia_meses, btu, etiqueta_ref)
            values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${nova.nome}, ${nova.tipo}, true, ${nova.marcaModelo}::text, ${nova.serie}::text, ${nova.compradoEm}::date,
                    ${nova.garantiaMeses}::int, ${nova.btu}::int, ${nova.etiquetaRef}::text)
            on conflict (id) do nothing returning id`),
        );
        // O id já existe e não é desta loja: quem pergunta não fica sabendo de quem é.
        if (!criado.length) throw outraNoLugar('APARELHO_JA_CADASTRADO');
        if (daCozinha(nova)) await this.acertar(tx, u, loja.id, agora);
        const { etiquetaRef, ...detalhe } = nova;
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'aparelho', id, acao: 'incluiu_aparelho', detalhe: { ...detalhe, comFoto: !!etiquetaRef } });
        return false;
      }),
    );
    if (!repetido && daCozinha(nova)) this.cozinhaMudou(u.tenantId, loja.id);
    return { id, repetido, texto: 'Aparelho cadastrado.' };
  }

  async mudar(u: AuthUser, unidade: string | null, id: string, dto: AparelhoMudadoDto, agora = Date.now()): Promise<Gravado> {
    exigirQuemMuda(u);
    const onde = await lojaDaLinha(this.db, u, unidade, 'aparelho', id, agora);
    if (!onde) throw naoAcheiOAparelho();
    const { loja, hoje } = onde;
    const feito = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const [antes] = await lerAparelhos(tx, u.tenantId, [loja.id], { id, travar: true });
        if (!antes) throw naoAcheiOAparelho();
        if (antes.versao !== dto.versao) throw conflito(TEXTOS.mudouAparelho, 'APARELHO_MUDOU');
        const depois = fichaDepois(antes, dto, hoje, u.tenantId);
        const mudou = CAMPOS.filter((c) => depois[c] !== antes[c]);
        if (!mudou.length) return null;
        const trocouDeTipo = depois.tipo !== antes.tipo;
        if (depois.emUso && (depois.nome !== antes.nome || !antes.emUso)) await conferirNome(tx, u.tenantId, loja.id, depois.nome, id);
        if (trocouDeTipo && daCozinha(antes)) await this.semMedidas(tx, u.tenantId, id);
        // O tipo que sai da cozinha: a rotina dele se encerra enquanto ela ainda o conhece.
        if (trocouDeTipo && daCozinha(antes) && !daCozinha(depois) && antes.emUso) {
          await tx.execute(sql`update aparelho set em_uso = false, updated_at = now() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
          await this.acertar(tx, u, loja.id, agora);
        }
        await tx.execute(sql`
          update aparelho set nome = ${depois.nome}, tipo = ${depois.tipo}, em_uso = ${depois.emUso}, marca_modelo = ${depois.marcaModelo}::text, serie = ${depois.serie}::text,
                 comprado_em = ${depois.compradoEm}::date, garantia_meses = ${depois.garantiaMeses}::int, btu = ${depois.btu}::int, etiqueta_ref = ${depois.etiquetaRef}::text, updated_at = now()
           where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        // Trocar o tipo recomeça as escolhas: as horas do balcão e a faixa da estufa não servem à geladeira.
        if (daCozinha(depois) && (trocouDeTipo || depois.emUso !== antes.emUso)) await this.acertar(tx, u, loja.id, agora, trocouDeTipo ? new Map([[id, SEM_ESCOLHA_PROPRIA]]) : undefined);
        const detalhe = Object.fromEntries(mudou.map((c) => (c === 'etiquetaRef' ? ['foto', { antes: !!antes[c], depois: !!depois[c] }] : [c, { antes: antes[c], depois: depois[c] }])));
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'aparelho', id, acao: 'mudou_aparelho', detalhe: { nome: antes.nome, ...detalhe } });
        return { saiu: antes.emUso && !depois.emUso, voltou: !antes.emUso && depois.emUso, naCozinha: daCozinha(antes) || daCozinha(depois) };
      }),
    );
    if (feito?.naCozinha) this.cozinhaMudou(u.tenantId, loja.id);
    const texto = !feito
      ? 'Nada mudou na ficha.'
      : feito.saiu
        ? 'Fora de uso. As manutenções dele saíram da agenda.'
        : feito.voltou
          ? 'De volta, com as manutenções dele na agenda.'
          : 'Guardado.';
    return { id, repetido: !feito, texto };
  }

  /** O tipo não muda depois da primeira medida: a planilha do mês diz o que se mediu, e de quê. */
  private async semMedidas(tx: Executor, tenantId: string, id: string): Promise<void> {
    const [m] = linhas(await tx.execute(sql`select 1 as ha from cozinha_medida where aparelho_id = ${id}::uuid and tenant_id = ${tenantId}::uuid limit 1`));
    if (m) throw conflito('Este aparelho já tem medidas anotadas na cozinha: o tipo não muda. Tire de uso e cadastre outro.', 'TIPO_EM_USO');
  }

  // ───────────────────────────────────────────── parou e voltou ───────────────────────────────

  /** Só acréscimo: cada vez que parou e cada vez que voltou é uma linha, com o dia e quem anotou. */
  async parada(u: AuthUser, unidade: string | null, aparelhoId: string, dto: ParadaDto, agora = Date.now()): Promise<Gravado> {
    const onde = await lojaDaLinha(this.db, u, unidade, 'aparelho', aparelhoId, agora);
    if (!onde) throw naoAcheiOAparelho();
    const { loja, hoje } = onde;
    const id = dto.id.toLowerCase();
    const nota = dto.nota === undefined ? null : cortar(dto.nota, 300);
    const repetido = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [a] = await lerAparelhos(tx, u.tenantId, [loja.id], { id: aparelhoId, travar: true });
        if (!a) throw naoAcheiOAparelho();
        const [ja] = linhas(await tx.execute(sql`select aparelho_id::text as de, tipo, dia::text as dia, nota from aparelho_parada where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
        if (ja && ja.de === aparelhoId && ja.tipo === dto.tipo && ja.dia === dto.dia && (ja.nota ?? null) === nota) return true;
        if (ja) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        if (a.versao !== dto.versao) throw conflito(TEXTOS.mudouAparelho, 'APARELHO_MUDOU');
        if (!a.emUso) throw conflito('Este aparelho está fora de uso. Volte a usar antes de anotar.', 'FORA_DE_USO');
        const dia = conferirDia(dto.dia, hoje);
        const antes = a.ultimaParada;
        const parado = antes?.tipo === 'parou';
        if (dto.tipo === 'parou' && parado) throw conflito(`Já está anotado como parado desde ${diaDito(antes.dia, hoje)}.`, 'JA_ESTA_PARADO');
        if (dto.tipo === 'voltou' && !parado) throw conflito('Este aparelho não está anotado como parado.', 'NAO_ESTA_PARADO');
        if (antes && dia < antes.dia)
          recusar(parado ? `Ele parou em ${diaDito(antes.dia, hoje)}: a volta não vem antes disso.` : `Ele voltou a funcionar em ${diaDito(antes.dia, hoje)}: não pode ter parado antes disso.`, 'DIA_ANTES_DA_ANTERIOR');
        // A que vale é a mais nova, e o relógio do outro lado pode estar adiantado: esta nunca fica atrás da anterior.
        const criada = linhas(
          await tx.execute(sql`
            insert into aparelho_parada (id, tenant_id, unidade_id, aparelho_id, tipo, dia, nota, em, por, por_nome)
            select ${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${aparelhoId}::uuid, ${dto.tipo}, ${dia}::date, ${nota}::text,
                   greatest(${instante(agora)}, (select max(p.em) + interval '1 millisecond' from aparelho_parada p where p.aparelho_id = ${aparelhoId}::uuid and p.tenant_id = ${u.tenantId}::uuid)),
                   ${u.colaboradorId}::uuid, ${u.nome ?? null}::text
            on conflict (id) do nothing returning id`),
        );
        if (!criada.length) throw outraNoLugar('ANOTACAO_JA_GRAVADA');
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: loja.id, entidade: 'aparelho', id: aparelhoId, acao: dto.tipo === 'parou' ? 'aparelho_parou' : 'aparelho_voltou', detalhe: { nome: a.nome, dia, nota } });
        return false;
      }),
    );
    return { id, repetido, texto: dto.tipo === 'parou' ? `Anotado: parou em ${diaCurto(dto.dia)}.` : `Anotado: voltou a funcionar em ${diaCurto(dto.dia)}.` };
  }

  // ───────────────────────────────────────────── mudar de loja ────────────────────────────────

  /**
   * O aparelho que vai para outra loja: a linha de lá é nova, com a ficha e as manutenções copiadas; a daqui sai de uso, com o histórico
   * na loja em que aconteceu. Só o presidente, e só na nuvem: o servidor de uma loja não cuida da outra.
   */
  async mudarDeLoja(u: AuthUser, unidade: string | null, id: string, dto: MudarDeLojaDto, agora = Date.now()): Promise<Gravado> {
    if (u.categoria !== 'presidente') throw proibido('Só o presidente muda um aparelho de loja.', 'SEM_ACESSO');
    if (ehServidorLocal()) throw conflito('Para mudar um aparelho de loja, abra o Regem pela internet: o servidor daqui só cuida desta loja.', 'SO_NA_NUVEM');
    const onde = await lojaDaLinha(this.db, u, unidade, 'aparelho', id, agora);
    if (!onde) throw naoAcheiOAparelho();
    const origem = onde.loja;
    const destino = (await lojasVisiveis(this.db, u, null)).find((l) => l.id === dto.lojaId.toLowerCase());
    if (!destino) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    if (destino.id === origem.id) recusar('Ele já é desta loja.', 'MESMA_LOJA');
    const novo = dto.id.toLowerCase();
    const regras = await this.prazos.daLoja(u.tenantId, destino.id, relogioDaLoja(destino.fuso).dia(agora));
    const mudou = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        // Sempre na mesma ordem: duas mudanças cruzadas não se esperam para sempre.
        for (const loja of [origem.id, destino.id].sort()) await travarALoja(tx, loja);
        const [ja] = linhas(await tx.execute(sql`select unidade_id::text as loja, veio_de::text as "veioDe" from aparelho where id = ${novo}::uuid and tenant_id = ${u.tenantId}::uuid`));
        if (ja && ja.loja === destino.id && ja.veioDe === id) return null;
        if (ja) throw outraNoLugar('APARELHO_JA_CADASTRADO');
        const [a] = await lerAparelhos(tx, u.tenantId, [origem.id], { id, travar: true });
        if (!a) throw naoAcheiOAparelho();
        if (a.versao !== dto.versao) throw conflito(TEXTOS.mudouAparelho, 'APARELHO_MUDOU');
        if (!a.emUso) throw conflito('Este aparelho está fora de uso. Volte a usar antes de mudar de loja.', 'FORA_DE_USO');
        const nome = dto.nome === undefined ? a.nome : cortar(dto.nome, 60);
        await conferirNome(tx, u.tenantId, destino.id, nome, novo);
        const servicos = await lerServicos(tx, u.tenantId, [origem.id], { aparelhoId: id });
        const registros = await lerRegistros(
          tx,
          u.tenantId,
          servicos.map((s) => s.id),
          PARA_A_ULTIMA_VEZ,
          false,
        );

        await tx.execute(sql`update aparelho set em_uso = false, updated_at = now() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        const criado = linhas(
          await tx.execute(sql`
            insert into aparelho (id, tenant_id, unidade_id, nome, tipo, em_uso, marca_modelo, serie, comprado_em, garantia_meses, btu, etiqueta_ref, veio_de)
            select ${novo}::uuid, tenant_id, ${destino.id}::uuid, ${nome}, tipo, true, marca_modelo, serie, comprado_em, garantia_meses, btu, etiqueta_ref, id
              from aparelho where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid
            on conflict (id) do nothing returning id`),
        );
        if (!criado.length) throw outraNoLugar('APARELHO_JA_CADASTRADO');
        if (daCozinha(a)) for (const loja of [origem.id, destino.id]) await this.acertar(tx, u, loja, agora);

        for (const s of servicos) {
          // A última vez vai junto, senão a data se perderia. A regra é a da cidade de lá: sem uma, fica sem prazo, e a tela diz.
          const ultima = ultimaVez(s, registrosQueValem(registros.get(s.id) ?? []));
          const daRegra = s.origem === 'cidade' ? prazosOferecidos(servicoDaChave(s.chave), regras).find((p) => p.origem === 'cidade') : null;
          const p = s.origem === 'cidade' ? (daRegra ? { prazo: daRegra.prazo, origem: daRegra.origem, origemTexto: daRegra.texto, origemUrl: daRegra.url } : SEM_PRAZO) : s;
          await tx.execute(sql`
            insert into manutencao_servico (id, tenant_id, unidade_id, aparelho_id, chave, nome, que, prazo_n, prazo_unidade, origem, origem_texto, origem_url, empresa, empresa_nome,
                                            folga, ultima_em, quando_encher, papel_tipo, por, por_nome)
            values (${uuidDeChave('manutencao_servico', s.id, novo)}::uuid, ${u.tenantId}::uuid, ${destino.id}::uuid, ${novo}::uuid, ${s.chave}, ${nome}, ${s.que}, ${p.prazo?.n ?? null}::int,
                    ${p.prazo?.u ?? null}::text, ${p.origem}::text, ${p.origemTexto}::text, ${p.origemUrl}::text, ${s.empresa}, ${s.empresaNome}::text, ${s.folga}::int,
                    ${ultima?.dia ?? null}::date, ${s.quandoEncher}, ${s.papelTipo}::text, ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)`);
        }
        if (a.ultimaParada?.tipo === 'parou')
          await tx.execute(sql`
            insert into aparelho_parada (id, tenant_id, unidade_id, aparelho_id, tipo, dia, nota, em, por, por_nome)
            values (${uuidDeChave('aparelho_parada', id, novo)}::uuid, ${u.tenantId}::uuid, ${destino.id}::uuid, ${novo}::uuid, 'parou', ${a.ultimaParada.dia}::date, 'Já veio parado da outra loja',
                    ${instante(agora)}, ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)`);
        const detalhe = { nome: a.nome, nomeNovo: nome, de: origem.nome, para: destino.nome, manutencoes: servicos.length };
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: origem.id, entidade: 'aparelho', id, acao: 'mudou_aparelho_de_loja', detalhe: { ...detalhe, agora: novo } });
        await anotarNaTrilha(this.auditoria, tx, u, { lojaId: destino.id, entidade: 'aparelho', id: novo, acao: 'recebeu_aparelho_de_outra_loja', detalhe: { ...detalhe, antes: id } });
        return a;
      }),
    );
    if (mudou && daCozinha(mudou)) for (const loja of [origem.id, destino.id]) this.cozinhaMudou(u.tenantId, loja);
    return { id: novo, repetido: !mudou, texto: `Agora é da ${/^loja\b/i.test(destino.nome) ? '' : 'loja '}${destino.nome}. O que foi anotado antes continua na loja de onde ele saiu.` };
  }
}
