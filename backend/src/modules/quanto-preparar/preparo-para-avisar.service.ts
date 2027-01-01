import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LeiturasParaAvisar } from '../../common/leituras-para-avisar';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa } from '../../common/pelo-mister';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { quanto } from '../compras-prontas/quanto-pedir.textos';
import { plural } from '../cozinha/cozinha-textos';
import { prontoDoTeste } from '../lixo/lixo-ditado';
import { paraAbrir, repeteNaSemana } from '../lixo/lixo-na-conversa';
import { linhasDe, type Proposta } from '../lixo/lixo-na-tela';
import { ONDE_FICA_O_LIXO, ROTA_DO_LIXO } from '../lixo/lixo.nomes';
import { LixoService } from '../lixo/lixo.service';
import type { LinhaDoLixo } from '../lixo/o-que-se-repete';
import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import type { ContaDaLoja } from './conta-do-preparo';
import { ContaDoPreparoService, type LojaDeAgora } from './conta-do-preparo.service';
import { naLista, type OrdensDitadas } from './preparo-ditado';
import { porqueSoMostra, linhaDaOrdem, nome, queCabem, semanaDaConta, textoDaSemana, textoDoAcaba, tituloDaLista } from './preparo-na-conversa';
import { DE_FABRICA } from './preparo.banco';
import { hojeNaLoja, linhas, listaPg, semOsDados, type Loja } from './preparo.comum';
import { lerRitmo, posicaoNoDia } from './preparo.leitura';
import { ROTA_DO_PREPARO } from './preparo.nomes';
import { diasQueServem, podeAcabar, ritmoDosDias, vaiAcabar, type RitmoDosDias } from './vai-acabar';

// O QUE O PREPARO TEM A AVISAR (QP4) — só lê, e não conhece o Mister: devolve os fatos e as frases, e quem escolhe a quem e manda é ele.
//
//  • `preparo_lista`: na hora que a loja escolheu, o que fazer e quanto, com "Abrir as ordens". `preparo_vai_acabar`: o item que acaba antes de
//    fechar, com o ritmo desta loja e o saldo conhecido. `preparo_semana`: na segunda, quanto a conta errou e o que se repete no lixo.
//  • A lista que já virou ordem, e o item que ganhou uma ordem ou que já acabou, somem daqui: o aviso fecha calado.
//  • A conta é a que a tela usa. Ler para avisar não guarda a previsão do dia: ela é a da hora da lista.

export const AVISOS_DO_PREPARO = ['preparo_lista', 'preparo_vai_acabar', 'preparo_semana'] as const;

/** Quem foi ligado no meio da tarde ainda recebe a lista; depois disso, ela já passou. */
const LISTA_ATE_MIN = 240;
/** Segunda, a partir das 9h da loja. */
const SEMANA = { dia: 1, desde: posicaoNoDia('09:00') };
/** Com botões, a mensagem tem até 1.024 letras, contando o título e o que acontece sem resposta. */
const LETRAS_DA_SEMANA = 820;
/** De quantos itens que se repetem o resumo fala. */
const REPETEM_NA_SEMANA = 3;

type DaLoja = { tenantId: string; loja: Loja; prontaAs: string };
/** O que se repete no lixo, e a primeira mudança que dá para testar. */
type NoLixo = { repetem: string[]; teste: { loja: Loja; linha: LinhaDoLixo; proposta: Proposta } | null };

@Injectable()
export class PreparoParaAvisarService implements AreaQueAvisa {
  private readonly log = new Logger('QuantoPreparar');
  private readonly leituras = new LeiturasParaAvisar<readonly DaLoja[]>(
    (t, lojas, agora) => this.daEmpresa(t, lojas, agora),
    (e) => this.log.warn(`avisos do preparo: não li uma empresa nesta volta (${semOsDados(e)})`),
  );
  /** O ritmo dos dias que já passaram não muda: lê-se uma vez por dia em cada loja. */
  private readonly ritmos = new Map<string, { dia: string; dias: string; ritmo: RitmoDosDias }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly contas: ContaDoPreparoService,
  ) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    if (!quantoPrepararLigado()) return null;
    return this.leituras.ler(porEmpresa(await this.lojas(empresas)), !empresas, agora);
  }

  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    return this.leituras.reler(tenantId, porEmpresa(await this.lojas([tenantId])).get(tenantId) ?? [], agora);
  }

  private async daEmpresa(tenantId: string, lojas: readonly DaLoja[], agora: Date): Promise<AvisoPeloMister[]> {
    const avisos: AvisoPeloMister[] = [];
    const contas: ContaDaLoja[] = [];
    for (const { loja, prontaAs } of lojas) {
      const conta = await this.contas.daLoja(tenantId, loja, agora);
      contas.push(conta);
      const de: LojaDeAgora = { loja, conta, vivo: await this.contas.aoVivo(tenantId, loja, conta, agora), freezer: [] };
      const posicao = posicaoNoDia(hojeNaLoja(loja, agora).hora);
      const lista = daLista(de, prontaAs, posicao);
      if (lista) avisos.push(lista);
      avisos.push(...(await this.oQueAcaba(tenantId, de, posicao)));
    }
    const primeira = lojas[0]?.loja;
    if (primeira && ehODiaDoResumo(primeira, agora)) avisos.push(...daSemana(contas, await this.noLixo(tenantId, lojas.map((l) => l.loja), agora), primeira, hojeNaLoja(primeira, agora).dia));
    return avisos;
  }

  /** Sem conseguir ler o lixo, o resumo sai só com a conta. */
  private async noLixo(tenantId: string, lojas: readonly Loja[], agora: Date): Promise<NoLixo> {
    try {
      const lixo = new LixoService(this.db);
      const lido = await lixo.ler(tenantId, lojas, lojas[0].sozinha, agora);
      const todas = linhasDe(lido, false);
      let teste: NoLixo['teste'] = null;
      for (const linha of paraAbrir(todas).slice(0, REPETEM_NA_SEMANA)) {
        const loja = lojas.find((l) => l.id === linha.loja)!;
        const { proposta } = linha.teste ? { proposta: null } : await lixo.abrir(tenantId, loja, linha.item, lido, linha);
        if (!proposta) continue;
        teste = { loja, linha, proposta };
        break;
      }
      // Com uma loja só, o nome dela não entra na frase.
      return { repetem: repeteNaSemana({ lojas: lojas[0].sozinha ? [] : lojas }, todas, REPETEM_NA_SEMANA), teste };
    } catch (e) {
      this.log.warn(`o resumo da semana saiu sem o lixo: não deu para ler (${semOsDados(e)})`);
      return { repetem: [], teste: null };
    }
  }

  private async oQueAcaba(tenantId: string, de: LojaDeAgora, posicao: number): Promise<AvisoPeloMister[]> {
    const { loja, conta, vivo } = de;
    const podem = naLista(de).linhas.filter(({ item }) => podeAcabar(item, vivo));
    if (!podem.length) return [];
    const ritmo = await this.ritmo(tenantId, loja, conta.hoje, [...new Set(podem.flatMap(({ item }) => diasQueServem(item)))].sort());
    return podem.flatMap(({ item, linha }): AvisoPeloMister[] => {
      const a = vaiAcabar(item, vivo, ritmo, posicao);
      if (!a) return [];
      const { titulo, detalhe } = textoDoAcaba(linha, a, item.conta === 'oferece' ? null : porqueSoMostra(item));
      const n = nome(item.nome);
      return [{
        tipo: 'preparo_vai_acabar', marco: `acaba:${loja.id}:${item.id}:${conta.hoje}`, lojaId: loja.id, titulo, detalhe, semResposta: 'nada é aberto, e o item acaba nessa hora', podeAbrir: true, aQualquerHora: true,
        fuso: loja.fuso ?? '',
        botoes: a.fazer
          ? [
              {
                titulo: 'Abrir a ordem',
                faz: {
                  acao: 'preparo_abrir',
                  pronto: {
                    lojaId: loja.id, alvo: `acaba:${item.id}`, titulo: `Abrir mais uma ordem de ${n}`, linhas: [linhaDaOrdem({ ...linha, prontoAte: null, comecarAs: null }, a.fazer)],
                    ditado: { dia: conta.hoje, lista: [], mudadas: [{ item: item.id, nome: n, unidade: item.unidade, quantidade: a.fazer, motivo: 'Outro motivo', soHoje: false, vistas: a.vistas }] } satisfies OrdensDitadas,
                  },
                },
              },
              { titulo: 'Agora não', responde: `Certo. ${n} deve acabar por volta das ${a.acabaAs}.` },
            ]
          : [{ titulo: 'Ver no Regem', rota: ROTA_DO_PREPARO, diz: 'Está em Tarefas › Pedidos de produção.' }],
      }];
    });
  }

  private async ritmo(tenantId: string, loja: Loja, dia: string, dias: readonly string[]): Promise<RitmoDosDias> {
    const g = this.ritmos.get(loja.id);
    const quais = dias.join(',');
    if (g && g.dia === dia && g.dias === quais) return g.ritmo;
    const ritmo = ritmoDosDias(await lerRitmo(this.db, tenantId, loja, dias));
    this.ritmos.set(loja.id, { dia, dias: quais, ritmo });
    return ritmo;
  }

  /** As lojas vivas com algum item preparado, com a hora da lista de cada empresa. */
  private async lojas(empresas: readonly string[] | null): Promise<DaLoja[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso, (select count(*) from unidade x where x.tenant_id = u.tenant_id and x.deleted_at is null) = 1 as sozinha,
               coalesce(a.pronta_as, ${DE_FABRICA.prontaAs}::text) as "prontaAs"
          from unidade u
          join empresa e on e.id = u.tenant_id and e.deleted_at is null
          left join preparo_ajuste a on a.tenant_id = u.tenant_id
         where u.deleted_at is null ${empresas ? sql`and u.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and exists (select 1 from item_estoque i join ficha_tecnica f on f.id = i.ficha_id and f.tenant_id = i.tenant_id and f.deleted_at is null
                        where i.tenant_id = u.tenant_id and i.deleted_at is null and i.ficha_id is not null and (i.unidade_id is null or i.unidade_id = u.id))
         order by u.tenant_id, u.nome, u.id`),
    );
    return lidas.map(({ tenantId, id, nome: n, fuso, sozinha, prontaAs }) => ({ tenantId, loja: { id, nome: String(n ?? ''), fuso: fuso ?? null, sozinha: !!sozinha }, prontaAs }));
  }
}

function porEmpresa(lojas: readonly DaLoja[]): Map<string, DaLoja[]> {
  const m = new Map<string, DaLoja[]>();
  for (const l of lojas) m.set(l.tenantId, [...(m.get(l.tenantId) ?? []), l]);
  return m;
}

/** A lista do dia. Só sai com o que fazer: com ordem para oferecer, ou, sem nenhuma aberta ainda, com a conta que se mostra. */
function daLista(de: LojaDeAgora, prontaAs: string, posicao: number): AvisoPeloMister | null {
  const desde = posicaoNoDia(prontaAs);
  if (posicao < desde || posicao >= desde + LISTA_ATE_MIN) return null;
  const { linhas: todas, conta } = naLista(de);
  const abrir = todas.map((x) => x.linha).filter((l) => l.situacao === 'abrir');
  const mostra = todas.map((x) => x.linha).filter((l) => l.situacao === 'mostra' && l.fazer);
  if (!abrir.length && (!mostra.length || todas.some((x) => x.linha.situacao === 'aberta'))) return null;
  const { cabem, fora } = queCabem(abrir.map((l) => linhaDaOrdem(l, l.fazer!)));
  const titulo = tituloDaLista(de.loja.nome, conta.hoje, !de.loja.sozinha);
  const verNaTela = { titulo: 'Ver a lista', rota: ROTA_DO_PREPARO, diz: 'Está em Tarefas › Pedidos de produção, em Preparo de hoje.' };
  const soMostro = queCabem(mostra.map((l) => linhaDaOrdem(l, l.fazer!)), 200);
  return {
    tipo: 'preparo_lista', marco: `lista:${de.loja.id}:${conta.hoje}`, lojaId: de.loja.id, titulo,
    detalhe: [
      abrir.length ? cabem.map((l) => `• ${l}`).join('\n') : '', fora ? `E mais ${plural(fora, 'item', 'itens')}, na tela.` : '',
      soMostro.cabem.length ? `Só mostro a conta, e quem decide é você:\n${soMostro.cabem.map((l) => `• ${l}`).join('\n')}${soMostro.fora ? `\nE mais ${soMostro.fora}, na tela.` : ''}` : '',
    ].filter(Boolean).join('\n\n'),
    semResposta: 'nenhuma ordem é aberta', podeAbrir: true, aQualquerHora: true, fuso: de.loja.fuso ?? '',
    botoes: [
      // O botão abre o que a mensagem mostrou, inteiro. A lista que não coube se abre pela tela.
      ...(abrir.length && !fora
        ? [{
            titulo: 'Abrir as ordens',
            faz: {
              acao: 'preparo_abrir',
              pronto: {
                lojaId: de.loja.id, alvo: 'preparo', titulo: `Abrir ${plural(abrir.length, 'ordem', 'ordens')} do ${titulo.replace(/^P/, 'p')}`, linhas: cabem,
                ditado: { dia: conta.hoje, lista: abrir.map((l) => ({ item: l.item, nome: nome(l.nome), unidade: l.unidade, fazer: l.fazer! })), mudadas: [] } satisfies OrdensDitadas,
              },
            },
          }]
        : []),
      verNaTela,
    ],
  };
}

function ehODiaDoResumo(loja: Loja, agora: Date): boolean {
  const { dia, hora } = hojeNaLoja(loja, agora);
  return diaDaSemana(dia) === SEMANA.dia && posicaoNoDia(hora) >= SEMANA.desde;
}
/** Uma vez, na segunda: o que a conta errou na semana que acabou de passar, o que se repete no lixo e o que dá para testar. */
function daSemana(contas: readonly ContaDaLoja[], lixo: NoLixo, loja: Loja, hoje: string): AvisoPeloMister[] {
  const s = semanaDaConta(contas);
  if (!s && !lixo.repetem.length) return [];
  const daConta = s ? textoDaSemana(s) : '';
  const t = lixo.teste;
  const noTeste = t ? oTesteInteiro(t) : '';
  // O botão faz o que a mensagem mostrou, inteiro. Sem espaço para os dois, o teste fica para a tela.
  const oferece = !!t && daConta.length + noTeste.length + lixo.repetem[0].length + 60 <= LETRAS_DA_SEMANA;
  const { cabem, fora } = queCabem(lixo.repetem, LETRAS_DA_SEMANA - daConta.length - (oferece ? noTeste.length : 0) - 50);
  const ondes = [s ? 'A conta está em Tarefas › Pedidos de produção, em Previsto e real.' : '', lixo.repetem.length ? `O que se repete no lixo está em ${ONDE_FICA_O_LIXO}, em O que vai para o lixo.` : ''];
  return [{
    tipo: 'preparo_semana', marco: `semana:${hoje}`, lojaId: null, titulo: s ? `A conta do preparo, de ${curto(somarDias(hoje, -7))} a ${curto(somarDias(hoje, -1))}` : 'O que se repete no lixo',
    detalhe: [
      daConta, cabem.length ? [...(s ? ['O que se repete no lixo:'] : []), ...cabem.map((l) => `• ${l}`)].join('\n') : '', fora ? (cabem.length ? 'O resto está na tela.' : 'O que se repete no lixo está na tela.') : '', oferece ? noTeste : '',
    ].filter(Boolean).join('\n\n'),
    semResposta: 'nada muda: é só para você saber', podeAbrir: true, aQualquerHora: false, fuso: loja.fuso ?? '',
    botoes: [
      ...(oferece
        ? [
            { titulo: 'Testar', faz: { acao: 'lixo_testar', pronto: prontoDoTeste(t.loja.id, t.linha, t.proposta, t.loja.sozinha ? null : t.loja.nome) } },
            { titulo: 'Agora não', responde: 'Certo, nada mudou. A loja continua fazendo como fazia.' },
          ]
        : []),
      { titulo: 'Ver no Regem', rota: s ? ROTA_DO_PREPARO : ROTA_DO_LIXO, diz: ondes.filter(Boolean).join(' ') },
    ],
  }];
}
/** "Dá para testar em Molho da casa, Loja Norte. Fazer 2 kg a menos nas próximas 3 terças: … Nesses dias, a lista do preparo pede no máximo 6 kg." */
function oTesteInteiro({ loja, linha, proposta: p }: NonNullable<NoLixo['teste']>): string {
  const q = (v: number): string => quanto(v, linha.unidade);
  const naLista = p.fazia === null ? 'Não sei quanto a loja faz nesse dia, e a lista do preparo não muda: quem faz menos é a cozinha.' : `Nesses dias, a lista do preparo pede no máximo ${q(Number(Math.max(0, p.fazia - p.menos).toPrecision(6)))}.`;
  return `Dá para testar em ${nome(linha.nome)}${loja.sozinha ? '' : `, ${nome(loja.nome)}`}. ${p.dita} ${naLista} Testo?`;
}
const curto = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
