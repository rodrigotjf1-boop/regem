'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { ApiError } from '@/lib/api';
import {
  apiLeitor,
  type ArquivoNaTela,
  type ContaDoMes,
  type FichaNaTela,
  type GuardarComFicha,
  type LeituraDoPapel,
  type LeituraNaTela,
  type OpcoesDoLeitor,
  type PapelGravado,
  type PapelJaGuardado,
  type PapelNaCaixa,
  type PapelSuspeito,
  type PrecoDaLeitura,
  type TextoParaMandar,
} from '@/lib/api-leitor';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { chavesQueDecidem, fichaVazia, oQueFoiLido, semResposta, type Edicoes } from '@/lib/ficha-do-papel';
import { SEM_MAIS, camposDoGuardar, camposDoSuspeito, pedidoDaConta, type MaisDoPapel, type OrigemDaLeitura, type PapelDeOrigem } from '@/lib/guardar-papel';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { GavetaGuardar, type Chegou } from '../gaveta-guardar';
import { ACEITA_O_ARQUIVO, mensagemDoErro, tamanhoDoArquivo } from '../partes';
import { Faixa, abrirArquivo, abrirEmOutraAba } from '../pecas';
import { ConferirOPapel } from './conferir-o-papel';
import { DialogoDoTexto } from './dialogo-do-texto';
import { AsPaginas, Lendo, NENHUM_PAPEL, OPreco, QuePapelE, type PapelEscolhido } from './etapas-do-leitor';
import { Feito, PapelDeSaude, Suspeito, type ComoGuardou } from './fim-da-leitura';
import { MaisSobreOPapel } from './mais-do-papel';
import type { PapelNaTela } from './o-papel';
import { useConferencia } from './usar-conferencia';
import { useOPapel, type Paginas } from './usar-o-papel';

// LEITOR DE DOCUMENTOS — "Guardar um papel" com a leitura por inteiro (protótipo `mockups/regem-leitor-de-documentos.html`, "Ler um
// papel"). A mesma gaveta serve ao papel novo, ao "Já renovei", ao aditivo, ao que a gerência mandou e ao "Ler agora" do que já está
// guardado: muda de onde vem o arquivo e o que acontece ao guardar. Nada é gravado antes do "Guardar", e a leitura não faz mais nada
// sozinha. O papel sem campos próprios (alvará, taxa…) segue para os campos de sempre, com o que foi lido.

/** O papel que se confere: o tipo, o arquivo lido e a versão que ele tinha (o que já está guardado). */
type Doc = { tipo: string; arquivo: ArquivoNaTela | null; sha256: string | null; versaoLida: string | null; motivo: string | null };

type Etapa =
  | { e: 'papel' }
  | { e: 'lendo' }
  /** `digitadas` = as páginas que a pessoa escreveu errado, para corrigir no campo. */
  | ({ e: 'preco'; digitadas?: string; erro: string | null } & OPrecoNaTela)
  | { e: 'ja_guardado'; r: PapelJaGuardado }
  | { e: 'suspeito'; r: PapelSuspeito; versaoLida: string | null }
  | { e: 'saude' }
  | { e: 'mandado'; r: PapelNaCaixa }
  | { e: 'parou'; titulo: string; texto: string; preencher: boolean; deNovo: boolean }
  | { e: 'que_papel'; motivo: string | null }
  | { e: 'conferir'; doc: Doc }
  | { e: 'campos'; chegou: Chegou }
  | { e: 'feito'; g: PapelGravado; como: ComoGuardou; abertas: string[] };

type QualLeitura = { paginas?: string; confirmo?: number; tipo?: string };
/** O preço, de que páginas ele fala e que papel a pessoa disse que é: a leitura que vem depois dele leva os dois. */
type OPrecoNaTela = { r: PrecoDaLeitura; paginas: string; tipo?: string };
type Lida = LeituraDoPapel & { versaoLida?: string | null };

/** O arquivo já está no servidor: o da caixa do presidente e o do papel guardado. */
const semArquivoAqui = (o: OrigemDaLeitura): boolean => o.de === 'mandado' || o.de === 'papel';

function pedirALeitura(o: OrigemDaLeitura, unidadeId: string, { paginas, confirmo, tipo }: QualLeitura, arquivo: File | null): Promise<Lida> {
  switch (o.de) {
    case 'novo':
      return apiLeitor.ler({ unidadeId, tipo: tipo ?? o.tipo, paginas, confirmo }, arquivo!);
    case 'renova':
      return apiLeitor.ler({ unidadeId, tipo: o.papel.tipo, paginas, confirmo }, arquivo!);
    case 'aditivo':
      return apiLeitor.ler({ unidadeId, aditivoDe: o.papel.id, paginas, confirmo }, arquivo!);
    case 'mandado':
      return apiLeitor.lerMandado(o.mandado.id, { tipo: tipo ?? o.mandado.tipo, paginas, confirmo });
    default:
      return apiLeitor.lerPapel(o.papel.id, { paginas, confirmo });
  }
}

/** Onde a gaveta começa: nas fotos; lendo, quando o arquivo já está no servidor; ou direto nos campos do papel que já foi lido. */
function primeiraEtapa(o: OrigemDaLeitura): Etapa {
  if (o.de === 'papel' && o.corrigir) return { e: 'conferir', doc: doGuardado(o) };
  return semArquivoAqui(o) ? { e: 'lendo' } : { e: 'papel' };
}
const doGuardado = (o: Extract<OrigemDaLeitura, { de: 'papel' }>): Doc => ({ tipo: o.papel.tipo, arquivo: null, sha256: o.leitura.sha256, versaoLida: o.leitura.versaoLida, motivo: null });

function tituloDa(o: OrigemDaLeitura): string {
  switch (o.de) {
    case 'novo':
      return 'Guardar um papel';
    case 'renova':
      return `Já renovei: ${o.papel.nome}`;
    case 'aditivo':
      return `Guardar um aditivo: ${o.papel.nome}`;
    case 'mandado':
      return `A gerência mandou: ${o.mandado.tipoNome}`;
    default:
      return `${o.corrigir ? 'Corrigir os campos' : 'Ler o papel'}: ${o.papel.nome}`;
  }
}

/** "Não é este papel?": o tipo certo, para ler de novo com os campos dele. */
function OutroPapel({ opcoes, leitor, tipo, lido, aoEscolher }: { opcoes: OpcoesDeVencimentos; leitor: OpcoesDoLeitor; tipo: string; lido: boolean; aoEscolher: (p: PapelEscolhido) => void }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState<PapelEscolhido>(NENHUM_PAPEL);
  const vaiLer = lido && !valor.mandar && !!leitor.familias[valor.tipo];
  return (
    <div className="space-y-2">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto((v) => !v)} className="min-h-11 rounded-sm text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Não é este papel?
      </button>
      {aberto && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <QuePapelE opcoes={opcoes} leitor={leitor} valor={valor} semSaude={false} aoEscolher={setValor} />
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={!valor.tipo || (!valor.mandar && valor.tipo === tipo)} onClick={() => aoEscolher(valor)}>
            {valor.mandar ? 'Mandar ao presidente' : vaiLer ? 'Ler de novo como este papel' : 'Continuar com este papel'}
          </Button>
          {vaiLer && <p className={`text-sm ${texto2}`}>Ler de novo usa a IA da empresa outra vez.</p>}
        </div>
      )}
    </div>
  );
}

export function GavetaDoLeitor({
  opcoes,
  leitor,
  origem: veio,
  aoFechar,
  aoMudar,
  aoVer,
}: {
  opcoes: OpcoesDeVencimentos;
  leitor: OpcoesDoLeitor;
  origem: OrigemDaLeitura;
  aoFechar: () => void;
  /** Algo foi gravado, ou saiu da caixa: a lista por baixo lê de novo. */
  aoMudar: () => void;
  /** Fecha esta gaveta e abre a do papel. */
  aoVer: (id: string) => void;
}) {
  const presidente = opcoes.nivel === 'presidente';
  const [origem, setOrigem] = useState(veio);
  const [lojaDita, setLojaDita] = useState(veio.de === 'novo' ? (veio.unidadeId ?? (opcoes.lojas.length === 1 ? opcoes.lojas[0].id : '')) : '');
  const [etapa, setEtapa] = useState<Etapa>(() => primeiraEtapa(veio));
  const [mais, setMais] = useState<MaisDoPapel>(SEM_MAIS);
  const [escolhido, setEscolhido] = useState<PapelEscolhido>(NENHUM_PAPEL);
  const [enviando, setEnviando] = useState(false);
  const [contaDoMes, setContaDoMes] = useState<ContaDoMes | null>(null);
  const [texto, setTexto] = useState<TextoParaMandar | null>(null);
  const [saindo, setSaindo] = useState(false);
  const papel = useOPapel();
  const { aberta: c, comecar, encerrar } = useConferencia();
  const pedir = useRef(soAMaisNova()).current;
  /** O preço que estava na tela: as páginas escritas errado voltam a ele. */
  const preco = useRef<OPrecoNaTela | null>(null);
  /** O que a pessoa já tinha preenchido, para depois de ler de novo a página que saiu ruim. */
  const preenchidas = useRef<{ tipo: string; edicoes: Edicoes } | null>(null);
  const trocando = useRef<{ pagina: number; relerComo: string | null } | null>(null);
  const foto = useRef<HTMLInputElement>(null);
  const doArquivo = useRef<HTMLInputElement>(null);
  const conteudo = useRef<HTMLDivElement>(null);
  const base = useId();

  const unidadeId = origem.de === 'novo' ? lojaDita : origem.de === 'mandado' ? origem.mandado.unidadeId : origem.papel.unidadeId;
  const loja = opcoes.lojas.find((l) => l.id === unidadeId);
  const hoje = loja?.hoje ?? hojeNaLoja();
  const nomeDoTipo = (t: string) => opcoes.tipos.find((x) => x.tipo === t)?.nome ?? 'Papel';
  const soCorrige = origem.de === 'papel' && origem.corrigir;

  // ───────────── ler ─────────────

  const comecarAConferir = (o: OrigemDaLeitura, doc: Doc, i: { base: FichaNaTela; leitura: LeituraNaTela | null; abertos: string[]; edicoes?: Edicoes }) => {
    comecar({
      tipo: doc.tipo,
      catalogo: leitor.familias[doc.tipo],
      ...i,
      pedir: (ficha, folgaDias) => apiLeitor.conta({ ...pedidoDaConta(o, { unidadeId, tipo: doc.tipo, sha256: doc.sha256 }), ficha, folgaDias }),
    });
    setEtapa({ e: 'conferir', doc });
  };

  /** Os campos de sempre: o papel que não tem campos próprios, só a data ou guardar sem ler. */
  const aosCampos = (o: OrigemDaLeitura, q: Pick<Chegou, 'tipo' | 'lido' | 'faixa'>) => {
    const paginas = o.de === 'novo' ? papel.paginas : null;
    const mandado = o.de === 'mandado' ? { id: o.mandado.id, arquivo: o.mandado.arquivo.nome } : undefined;
    void pedir(
      async () => (paginas ? await papel.arquivo(paginas) : null),
      (arquivo) => setEtapa({ e: 'campos', chegou: { titulo: tituloDa(o), unidadeId, arquivo, mandado, ...q } }),
      (e) => toast.error(mensagemDoErro(e, 'Não deu para abrir o arquivo agora. Tente de novo.')),
    );
  };

  /** A pessoa preenche os campos do papel; o arquivo vai junto ao guardar. */
  const preencher = (o: OrigemDaLeitura, tipo: string, motivo: string | null) => {
    const catalogo = leitor.familias[tipo];
    if (!catalogo) return aosCampos(o, { tipo, faixa: motivo ?? undefined });
    const doc: Doc = o.de === 'papel' ? { ...doGuardado(o), motivo } : { tipo, arquivo: null, sha256: null, versaoLida: null, motivo };
    // O aditivo só traz o que muda: nenhum campo do contrato falta nele.
    comecarAConferir(o, doc, { base: fichaVazia(leitor.versaoDaFicha), leitura: null, abertos: o.de === 'aditivo' ? [] : chavesQueDecidem(catalogo) });
  };

  /** Sem a leitura (a IA desligada, o teto do dia, o PDF com senha): o papel cujo tipo já se sabe vai direto aos campos dele. */
  const semLeitura = (o: OrigemDaLeitura, motivo: string | null, dito?: string) => {
    const tipo = dito ?? (o.de === 'novo' ? o.tipo : o.de === 'mandado' ? o.mandado.tipo : o.papel.tipo);
    if (tipo) return preencher(o, tipo, motivo);
    setEscolhido(NENHUM_PAPEL);
    setEtapa({ e: 'que_papel', motivo });
  };

  const chegou = (r: Lida, o: OrigemDaLeitura, q: QualLeitura) => {
    switch (r.situacao) {
      case 'preco':
        preco.current = { r, paginas: q.paginas ?? '', tipo: q.tipo };
        return setEtapa({ e: 'preco', ...preco.current, erro: null });
      case 'ja_guardado':
        return setEtapa({ e: 'ja_guardado', r });
      case 'suspeito':
        return setEtapa({ e: 'suspeito', r, versaoLida: r.versaoLida ?? null });
      case 'saude':
        // O arquivo sai da tela na hora; o da caixa, o servidor já tirou.
        papel.limpar();
        if (o.de === 'mandado') aoMudar();
        return setEtapa({ e: 'saude' });
      case 'mandado':
        papel.limpar();
        return setEtapa({ e: 'mandado', r });
      case 'so_presidente':
        papel.limpar();
        return setEtapa({ e: 'parou', titulo: 'Este papel fica com o presidente', texto: r.motivo, preencher: false, deNovo: false });
      case 'nao_e_papel':
        return setEtapa({
          e: 'parou',
          titulo: 'Isto não parece um papel da loja',
          texto: `${r.motivo ? `${r.motivo.trim().replace(/[.!]+$/, '')}. ` : ''}Mande o papel inteiro e de frente, ou preencha os campos.`,
          preencher: true,
          deNovo: false,
        });
      case 'sem_leitura':
        return semLeitura(o, r.motivo, q.tipo);
      default: {
        const { leitura, arquivo, motivo } = r;
        const catalogo = leitor.familias[r.tipo];
        if (leitura?.ficha && catalogo) {
          const antes = preenchidas.current?.tipo === r.tipo ? preenchidas.current.edicoes : undefined;
          const doc: Doc = { tipo: r.tipo, arquivo: arquivo ?? null, sha256: arquivo?.sha256 ?? null, versaoLida: r.versaoLida ?? null, motivo };
          // A leitura que não trouxe os campos abre os que decidem, para preencher.
          return comecarAConferir(o, doc, { base: leitura.ficha, leitura, abertos: motivo && o.de !== 'aditivo' ? chavesQueDecidem(catalogo) : [], edicoes: antes });
        }
        if (o.de === 'novo' || o.de === 'mandado') return aosCampos(o, { tipo: r.tipo, lido: r });
        return preencher(o, o.papel.tipo, motivo ?? 'A leitura não trouxe os campos. Preencha com o que está no papel.');
      }
    }
  };

  const naoLeu = (erro: unknown, o: OrigemDaLeitura, q: QualLeitura) => {
    const code = erro instanceof ApiError ? erro.code : undefined;
    const msg = mensagemDoErro(erro, 'Não deu para ler o papel agora. Tente de novo.');
    if (code === 'LEITOR_PAGINAS_INVALIDAS' && preco.current) return setEtapa({ e: 'preco', ...preco.current, digitadas: q.paginas, erro: msg });
    if (code === 'LEITOR_INTEIRO_DESLIGADO') return semLeitura(o, msg);
    if (semArquivoAqui(o)) {
      const resolvido = code === 'LEITOR_MANDADO_RESOLVIDO' || code === 'LEITOR_MANDADO_NAO_ENCONTRADO' || code === 'VENCIMENTO_NAO_ENCONTRADO';
      if (resolvido) aoMudar();
      return setEtapa({ e: 'parou', titulo: resolvido ? 'Este papel não está mais aqui' : 'Não deu para ler agora', texto: msg, preencher: !resolvido, deNovo: !resolvido });
    }
    // As fotos continuam na tela: é só tentar de novo.
    toast.error(msg);
    setEtapa({ e: 'papel' });
  };

  const ler = (q: QualLeitura = {}, com: { origem?: OrigemDaLeitura; paginas?: Paginas } = {}) => {
    const o = com.origem ?? origem;
    const paginas = com.paginas ?? papel.paginas;
    if (!semArquivoAqui(o) && !paginas) return;
    setEtapa({ e: 'lendo' });
    void pedir(
      async () => pedirALeitura(o, unidadeId, q, semArquivoAqui(o) ? null : await papel.arquivo(paginas!)),
      (r) => chegou(r, o, q),
      (e) => naoLeu(e, o, q),
    );
  };

  // O papel que já está no servidor começa sozinho. O `setTimeout` é para a leitura (que se paga) sair uma vez só: em modo estrito, o
  // React monta, desmonta e monta de novo.
  useEffect(() => {
    const t = setTimeout(() => {
      if (veio.de === 'papel' && veio.corrigir) {
        const ficha = veio.leitura.situacao === 'lida' ? veio.leitura.ficha : null;
        if (ficha && (ficha.campos.length || ficha.perguntas.length)) comecarAConferir(veio, doGuardado(veio), { base: ficha, leitura: null, abertos: [] });
        else preencher(veio, veio.papel.tipo, null);
      } else if (veio.de === 'papel') {
        // O preço de ler por inteiro já apareceu na gaveta do papel.
        const { leitura } = veio;
        ler({ confirmo: leitura.situacao === 'sem_ler' && leitura.preco ? (leitura.paginas ?? undefined) : undefined });
      } else if (veio.de === 'mandado') ler();
    }, 0);
    return () => {
      clearTimeout(t);
      pedir.invalidar();
    };
    // Só na abertura: outro papel é outra gaveta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A cada etapa, o teclado e o leitor de tela começam do alto do conteúdo novo.
  const abriu = useRef(false);
  useEffect(() => {
    if (abriu.current) {
      conteudo.current?.focus();
      conteudo.current?.scrollIntoView({ block: 'start' });
    }
    abriu.current = true;
  }, [etapa.e]);

  // ───────────── as fotos ─────────────

  const escolher = (qual: 'foto' | 'arquivo', troca: typeof trocando.current = null) => {
    trocando.current = troca;
    (qual === 'foto' ? foto : doArquivo).current?.click();
  };
  const chegaram = async (lista: FileList | null) => {
    const troca = trocando.current;
    trocando.current = null;
    if (!lista?.length) return;
    const paginas = await papel.receber([...lista], troca?.pagina ?? null);
    if (!paginas) return;
    if ('pdf' in paginas) return ler({}, { paginas });
    if (troca?.relerComo) {
      if (c) preenchidas.current = { tipo: troca.relerComo, edicoes: c.edicoes };
      ler({ tipo: troca.relerComo }, { paginas });
    }
  };

  // ───────────── guardar ─────────────

  const arquivoQueVai = async (): Promise<File | null> => (semArquivoAqui(origem) || !papel.paginas ? null : papel.arquivo(papel.paginas));

  const gravar = async (fazer: () => Promise<void>) => {
    if (enviando) return;
    setContaDoMes(null);
    setEnviando(true);
    try {
      await fazer();
    } catch (e) {
      const jaTem = e instanceof ApiError && e.code === 'LEITOR_CONTA_DO_MES' ? (e.details as { contaDoMes?: ContaDoMes } | undefined)?.contaDoMes : undefined;
      if (jaTem) setContaDoMes(jaTem);
      else {
        toast.error(mensagemDoErro(e, 'Não deu para guardar o papel agora. Tente de novo.'));
        // Outra pessoa mexeu no papel enquanto esta conferia: a gaveta dele mostra como está agora.
        if (e instanceof ApiError && e.code === 'VENCIMENTO_MUDOU' && origem.de === 'papel') aoVer(origem.papel.id);
      }
    } finally {
      setEnviando(false);
    }
  };

  const guardarNovo = (campos: GuardarComFicha, ficha: FichaNaTela | null, como: ComoGuardou, abertas: string[] = []) =>
    gravar(async () => {
      const g = await apiLeitor.guardar(campos, ficha, await arquivoQueVai());
      aoMudar();
      setEtapa({ e: 'feito', g, como, abertas });
      encerrar();
      papel.limpar();
    });
  const naFicha = (q: Parameters<typeof apiLeitor.gravarFicha>[1], feito: string) =>
    gravar(async () => {
      if (origem.de !== 'papel') return;
      await apiLeitor.gravarFicha(origem.papel.id, q);
      toast.success(feito);
      aoMudar();
      aoVer(origem.papel.id);
    });

  /** `trocar` = a resposta de "Já tem a conta deste mês. Trocar?". */
  const guardar = (trocar: boolean | null) => {
    if (etapa.e !== 'conferir' || !c || c.conta !== 'pronta') return;
    if (trocar === null && c.leitura?.contaDoMes) return setContaDoMes(c.leitura.contaDoMes);
    const { doc } = etapa;
    if (origem.de === 'papel') return void naFicha({ sha256: doc.sha256, versaoLida: doc.versaoLida, ficha: c.ficha, folgaDias: c.folgaDias, trocarConta: trocar ?? undefined }, 'Papel conferido e guardado.');
    const campos = camposDoGuardar(origem, { unidadeId, tipo: doc.tipo, folgaDias: c.folgaDias, mais, escolheQuemAbre: presidente && !reservado(doc.tipo), trocarConta: trocar });
    // Sem nenhum campo, o papel entra "ainda sem ler": dá para ler depois.
    const vazia = !c.ficha.campos.length && !c.ficha.perguntas.length;
    void guardarNovo(campos, vazia ? null : c.ficha, origem.de === 'renova' || origem.de === 'aditivo' ? origem.de : 'novo', c.itens.filter(semResposta).map((i) => i.rotulo));
  };
  const reservado = (t: string) => !!opcoes.tipos.find((x) => x.tipo === t)?.soPresidente;

  const guardarSuspeito = (r: PapelSuspeito, versaoLida: string | null) =>
    origem.de === 'papel'
      ? naFicha({ sha256: r.arquivo.sha256, versaoLida, suspeito: true }, 'Marcado como suspeito, sem data e sem conta.')
      : guardarNovo(camposDoSuspeito(origem, unidadeId, r), null, 'suspeito');

  const mandarAoPresidente = (tipo: string) =>
    gravar(async () => {
      const arquivo = await arquivoQueVai();
      if (arquivo) chegou(await apiLeitor.mandar(unidadeId, tipo, arquivo), origem, {});
    });

  const tirarDaCaixa = () =>
    gravar(async () => {
      if (origem.de !== 'mandado') return;
      await apiLeitor.descartarMandado(origem.mandado.id);
      toast.success('Saiu da caixa. O guardado continua como está.');
      aoMudar();
      aoFechar();
    });

  // ───────────── sair e recomeçar ─────────────

  const recomecar = () => {
    pedir.invalidar();
    encerrar();
    papel.limpar();
    preenchidas.current = null;
    setOrigem({ de: 'novo', unidadeId });
    setLojaDita(unidadeId);
    setMais(SEM_MAIS);
    setEscolhido(NENHUM_PAPEL);
    setEtapa({ e: 'papel' });
  };
  /** De volta às fotos: elas continuam ali, e o que foi preenchido não. */
  const voltarAsFotos = () => {
    pedir.invalidar();
    encerrar();
    setEtapa({ e: 'papel' });
  };
  const descartar = (dito: string) => {
    toast.success(dito);
    aoFechar();
  };

  const mudou = !!c && (Object.keys(c.edicoes).length > 0 || c.folga.trim() !== '');
  const temOQuePerder = etapa.e === 'conferir' ? !!c && (!soCorrige || mudou) : (etapa.e === 'papel' && papel.fotos.length > 0) || (etapa.e === 'lendo' && !!papel.paginas);
  const fechar = () => {
    if (enviando) return;
    if (temOQuePerder) setSaindo(true);
    else aoFechar();
  };

  // ───────────── o que cada etapa mostra ─────────────

  if (etapa.e === 'campos')
    return (
      <GavetaGuardar
        opcoes={opcoes}
        chegou={etapa.chegou}
        aoVoltarAoLeitor={origem.de === 'mandado' ? aoFechar : (outroPapel) => (outroPapel ? recomecar() : voltarAsFotos())}
        aoFechar={aoFechar}
        aoGuardar={aoMudar}
        aoVerNaLista={aoVer}
      />
    );

  let corpo: React.ReactNode = null;
  let rodape: React.ReactNode = null;
  let larga = false;
  const botao = (rotulo: string, acao: () => void, variant: 'default' | 'outline' | 'ghost' = 'outline') => (
    <Button key={rotulo} type="button" variant={variant} disabled={enviando} className="h-auto min-h-11 whitespace-normal" onClick={acao}>
      {rotulo}
    </Button>
  );

  switch (etapa.e) {
    case 'papel': {
      const semLoja = !unidadeId;
      const tem = papel.fotos.length > 0;
      corpo = (
        <div className="space-y-5">
          {origem.de === 'renova' && <p className="text-sm">Mande o papel novo. Ele toma o lugar de &quot;{origem.papel.nome}&quot;, que fica no histórico.</p>}
          {origem.de === 'aditivo' && <p className="text-sm">O aditivo fica dentro de &quot;{origem.papel.nome}&quot;, e as datas que ele muda passam a valer.</p>}
          {origem.de === 'novo' && opcoes.lojas.length > 1 && (
            <section className="space-y-2">
              <h3 className="font-display text-base font-bold">De que loja é?</h3>
              <Label htmlFor={`${base}-loja`} className="sr-only">
                Loja
              </Label>
              <Select id={`${base}-loja`} value={lojaDita} onChange={(e) => setLojaDita(e.target.value)}>
                <option value="">Escolha a loja</option>
                {opcoes.lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
            </section>
          )}
          <section className="space-y-3" role="group" aria-labelledby={`${base}-foto`}>
            <h3 id={`${base}-foto`} className="font-display text-base font-bold">
              A foto ou o PDF
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant={tem ? 'outline' : 'default'} disabled={semLoja || papel.abrindo} onClick={() => escolher('foto')}>
                {papel.abrindo ? 'Abrindo a foto…' : tem ? 'Mais uma página' : 'Tirar foto'}
              </Button>
              <Button type="button" variant="outline" disabled={semLoja || papel.abrindo} onClick={() => escolher('arquivo')}>
                Escolher arquivo
              </Button>
            </div>
            <p className={`text-sm ${texto2}`}>
              {semLoja
                ? 'Escolha a loja primeiro.'
                : `Uma foto por página, na ordem, ou um PDF de até 10 MB.${leitor.lerInteiro ? ` A IA da empresa lê o papel${leitor.precoAcima > 0 ? `; com mais de ${leitor.precoAcima} páginas, mostro o preço antes` : ', e o preço aparece antes'}.` : ''} Você confere tudo antes de guardar.`}
            </p>
            {tem && <AsPaginas fotos={papel.fotos} ocupado={papel.abrindo} aoTrocar={(pagina) => escolher('foto', { pagina, relerComo: null })} aoTirar={papel.tirar} />}
            {papel.pdf && (
              <p className="break-words text-sm">
                {papel.pdf.name} · {tamanhoDoArquivo(papel.pdf.size)}
              </p>
            )}
            {origem.de === 'novo' && !papel.paginas && (
              <p className="pt-2">
                <button
                  type="button"
                  className="min-h-11 rounded-sm text-left text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => aosCampos(origem, { tipo: origem.tipo })}
                >
                  Não tenho o papel aqui: quero só anotar a data
                </button>
              </p>
            )}
          </section>
        </div>
      );
      if (papel.paginas)
        rodape = (
          <Button type="button" disabled={semLoja || papel.abrindo} onClick={() => ler()}>
            Ler o papel
          </Button>
        );
      break;
    }

    case 'lendo':
      corpo = <Lendo />;
      break;

    case 'preco': {
      const { r, paginas, erro } = etapa;
      const digitadas = etapa.digitadas ?? paginas;
      const aMao = origem.de === 'renova' || origem.de === 'papel';
      const semLer = () => {
        if (origem.de === 'renova' || origem.de === 'papel') return preencher(origem, origem.papel.tipo, null);
        if (origem.de === 'aditivo') return void guardarNovo(camposDoGuardar(origem, { unidadeId, tipo: origem.papel.tipo, folgaDias: undefined, mais, escolheQuemAbre: false, trocarConta: null }), null, 'aditivo');
        aosCampos(origem, { tipo: etapa.tipo ?? (origem.de === 'mandado' ? origem.mandado.tipo : origem.tipo), faixa: 'Guardado sem ler, o papel fica como "Ainda sem ler". Dá para ler depois, pela gaveta dele.' });
      };
      corpo = <OPreco key={`${digitadas}|${r.aLer}|${erro ?? ''}`} r={r} escolhidas={paginas} digitadas={digitadas} erro={erro} semLer={aMao ? 'Preencher à mão' : 'Guardar sem ler'} aoLer={(q) => ler({ ...q, tipo: etapa.tipo })} aoSemLer={semLer} />;
      rodape = semArquivoAqui(origem) ? botao(origem.de === 'mandado' ? 'Deixar na caixa' : 'Deixar para depois', aoFechar) : botao('Voltar', voltarAsFotos);
      break;
    }

    case 'ja_guardado': {
      const { r } = etapa;
      const outro: PapelDeOrigem = { id: r.papel.id, nome: r.papel.nome, tipo: r.papel.tipo, unidadeId, loja: loja?.nome ?? '', mime: null };
      corpo = <Faixa tom="info" titulo={r.frase} />;
      rodape = (
        <>
          {origem.de === 'mandado'
            ? botao('Tirar da caixa', () => void tirarDaCaixa())
            : origem.de === 'novo'
              ? botao('Descartar', () => descartar('Descartado. O guardado continua como está.'))
              : botao('Mandar outro arquivo', () => {
                  papel.limpar();
                  voltarAsFotos();
                })}
          {origem.de === 'novo' &&
            r.papel.aceitaAditivo &&
            botao('É um aditivo dele', () => {
              const o: OrigemDaLeitura = { de: 'aditivo', papel: outro };
              setOrigem(o);
              ler({}, { origem: o });
            })}
          {botao('Abrir o que já está', () => aoVer(r.papel.id), 'default')}
        </>
      );
      break;
    }

    case 'suspeito': {
      const { r, versaoLida } = etapa;
      corpo = <Suspeito r={r} />;
      rodape = (
        <>
          {origem.de === 'mandado'
            ? botao('Deixar na caixa', aoFechar)
            : origem.de === 'papel'
              ? botao('Cancelar', aoFechar)
              : botao('Descartar', () => descartar('Descartado. O arquivo não ficou guardado.'))}
          {botao(enviando ? 'Guardando…' : origem.de === 'papel' ? 'Marcar como suspeito' : 'Guardar como suspeito', () => void guardarSuspeito(r, versaoLida), 'default')}
        </>
      );
      break;
    }

    case 'saude':
      corpo = (
        <PapelDeSaude
          guardado={origem.de === 'papel'}
          aoAnotarExame={
            origem.de !== 'papel' && opcoes.tipos.some((t) => t.tipo === 'saude')
              ? () => {
                  setOrigem({ de: 'novo', unidadeId });
                  setEtapa({ e: 'campos', chegou: { titulo: 'Guardar um papel', unidadeId, arquivo: null, tipo: 'saude' } });
                }
              : null
          }
        />
      );
      rodape = origem.de === 'papel' ? botao('Ver o papel', () => aoVer(origem.papel.id), 'default') : botao('Fechar', aoFechar);
      break;

    case 'mandado':
      corpo = (
        <div className="space-y-3">
          {etapa.r.aviso && <Faixa tom="critico" titulo={etapa.r.aviso} />}
          <Faixa tom="ok" titulo={etapa.r.frase} />
        </div>
      );
      rodape = (
        <>
          {botao('Guardar outro', recomecar)}
          {botao('Fechar', aoFechar, 'default')}
        </>
      );
      break;

    case 'parou':
      corpo = (
        <Faixa tom="aviso" titulo={etapa.titulo}>
          {etapa.texto}
        </Faixa>
      );
      rodape = (
        <>
          {semArquivoAqui(origem) ? botao('Fechar', aoFechar) : botao(papel.paginas ? 'Mandar outro arquivo' : 'Guardar outro', papel.paginas ? voltarAsFotos : recomecar)}
          {etapa.preencher && botao('Preencher os campos', () => semLeitura(origem, null))}
          {etapa.deNovo && botao('Tentar de novo', () => ler(), 'default')}
        </>
      );
      break;

    case 'que_papel':
      corpo = (
        <div className="space-y-5">
          {etapa.motivo && <Faixa tom="info" titulo={etapa.motivo} />}
          <QuePapelE opcoes={opcoes} leitor={leitor} valor={escolhido} semSaude={false} aoEscolher={setEscolhido} />
          {escolhido.mandar && <p className="text-sm">Este papel fica com o presidente e o C&amp;O. Você manda, e ele confere.</p>}
        </div>
      );
      rodape = (
        <>
          {botao('Voltar', voltarAsFotos)}
          <Button type="button" disabled={!escolhido.tipo || enviando} onClick={() => (escolhido.mandar ? void mandarAoPresidente(escolhido.tipo) : aoEscolherOTipo(escolhido.tipo))}>
            {escolhido.mandar ? (enviando ? 'Mandando…' : 'Mandar ao presidente') : 'Continuar'}
          </Button>
        </>
      );
      break;

    case 'conferir': {
      const { doc } = etapa;
      if (!c) {
        corpo = <SkeletonList rows={4} />;
        break;
      }
      const aoLado: PapelNaTela | null =
        origem.de === 'mandado'
          ? { fotos: [], abrir: (p) => void abrirEmOutraAba(() => apiLeitor.arquivoDoMandado(origem.mandado.id), origem.mandado.arquivo.nome, p) }
          : origem.de === 'papel'
            ? doc.sha256
              ? { fotos: [], abrir: (p) => void abrirArquivo(origem.papel.id, origem.papel.nome, p) }
              : null
            : papel.paginas
              ? { fotos: papel.fotos.map((f) => f.url), abrir: (p) => void abrirEmOutraAba(() => papel.arquivo(papel.paginas!), 'papel', p) }
              : null;
      larga = !!aoLado;
      const mime = origem.de === 'mandado' ? origem.mandado.arquivo.mime : origem.de === 'papel' ? origem.papel.mime : null;
      const ehUmPdf = mime ? mime === 'application/pdf' : !!papel.pdf;
      const soDoPresidente = reservado(doc.tipo) || (presidente && mais.quemAbre === 'presidente');
      const quemAbre = soDoPresidente ? 'só você e o C&O abrem' : presidente ? 'a gerência da loja também abre' : 'o presidente e o C&O também abrem';
      const linha = [doc.arquivo ? `Lido: ${oQueFoiLido(doc.arquivo, ehUmPdf)}` : null, origem.de === 'papel' ? null : quemAbre, soCorrige ? null : 'nada foi guardado ainda'].filter(Boolean).join(' · ');
      const perguntas = c.itens.filter(semResposta).length;
      const nada = origem.de === 'papel' && !c.ficha.campos.length;
      const falta =
        c.conta === 'contando'
          ? 'Refazendo a conta…'
          : c.conta === 'recusada'
            ? 'Confira o campo marcado.'
            : c.conta === 'sem_resposta'
              ? 'Falta refazer a conta.'
              : nada
                ? 'Preencha pelo menos um campo.'
                : soCorrige && !mudou
                  ? 'Nada mudou ainda.'
                  : null;
      const mandar = c.leitura?.mandar;
      corpo = (
        <div className="space-y-5">
          <div>
            <p className="break-words text-sm font-semibold">{[nomeDoTipo(doc.tipo), loja?.nome].filter(Boolean).join(' · ')}</p>
            {linha && <p className={`break-words text-sm ${texto2}`}>{linha}</p>}
            {(origem.de === 'novo' || origem.de === 'mandado') && (
              <OutroPapel
                key={doc.tipo}
                opcoes={opcoes}
                leitor={leitor}
                tipo={doc.tipo}
                lido={!!doc.arquivo}
                aoEscolher={(p) => (p.mandar ? void mandarAoPresidente(p.tipo) : doc.arquivo && leitor.familias[p.tipo] ? lerComo(p.tipo) : aoEscolherOTipo(p.tipo))}
              />
            )}
          </div>
          {doc.motivo && <Faixa tom="info" titulo={doc.motivo} />}
          <ConferirOPapel c={c} papel={aoLado} hoje={hoje} folga aoTirarDeNovo={papel.fotos.length ? (pagina) => escolher('foto', { pagina, relerComo: doc.tipo }) : null}>
            {origem.de === 'renova' ? (
              <p className={`text-sm ${texto2}`}>O nome, quem cuida e quem abre continuam os do papel de antes.</p>
            ) : origem.de === 'papel' ? null : (
              <MaisSobreOPapel valor={mais} aoMudar={setMais} opcoes={opcoes} unidadeId={unidadeId} tipo={doc.tipo} />
            )}
          </ConferirOPapel>
        </div>
      );
      rodape = (
        <>
          <span className={`mr-auto min-w-0 self-center text-sm ${texto2}`} role="status">
            {falta ?? (soCorrige ? '' : 'Nada é guardado antes de você conferir.')}
          </span>
          {origem.de === 'mandado'
            ? botao('Deixar na caixa', fechar)
            : origem.de === 'papel'
              ? botao('Cancelar', fechar)
              : botao('Descartar', () => (temOQuePerder ? setSaindo(true) : aoFechar()))}
          {mandar && botao(mandar.titulo, () => setTexto(mandar))}
          <Button type="button" disabled={!!falta || enviando} onClick={() => guardar(null)}>
            {enviando ? 'Guardando…' : perguntas ? 'Guardar assim mesmo' : 'Guardar'}
          </Button>
        </>
      );
      break;
    }

    case 'feito': {
      const { g, como, abertas } = etapa;
      corpo = <Feito g={g} como={como} contrato={origem.de === 'aditivo' ? origem.papel.nome : null} abertas={abertas} hoje={hoje} />;
      rodape = (
        <>
          {origem.de === 'novo' ? botao('Guardar outro', recomecar) : botao('Fechar', aoFechar)}
          {botao('Ver o papel', () => aoVer(g.id), 'default')}
        </>
      );
      break;
    }
  }

  /** Ler de novo, com o tipo que a pessoa disse. O que ela preencheu era de outro papel. */
  function lerComo(tipo: string) {
    preenchidas.current = null;
    if (tipo === 'saude') return paraSaude();
    ler({ tipo });
  }
  function aoEscolherOTipo(tipo: string) {
    if (opcoes.tipos.find((t) => t.tipo === tipo)?.categoria === 'saude') return paraSaude();
    encerrar();
    preencher(origem, tipo, null);
  }
  /** A pessoa disse que é papel de saúde: o arquivo sai daqui sem passar por mais nada. O da caixa, quem tira é o servidor. */
  function paraSaude() {
    if (origem.de === 'mandado') return ler({ tipo: 'saude' });
    encerrar();
    papel.limpar();
    setEtapa({ e: 'saude' });
  }

  return (
    <>
      <Gaveta titulo={tituloDa(origem)} aoFechar={fechar} rodape={rodape} media larga={larga}>
        <div ref={conteudo} tabIndex={-1} className="scroll-mt-4 outline-none">
          {corpo}
        </div>
        <input
          ref={foto}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Tirar foto do papel"
          tabIndex={-1}
          onChange={(e) => {
            void chegaram(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={doArquivo}
          type="file"
          accept={ACEITA_O_ARQUIVO}
          multiple
          className="hidden"
          aria-label="Escolher as fotos ou o PDF do papel"
          tabIndex={-1}
          onChange={(e) => {
            void chegaram(e.target.files);
            e.target.value = '';
          }}
        />
      </Gaveta>
      {contaDoMes && (
        <Dialogo
          titulo="Esta conta já está no histórico"
          alerta
          aoFechar={() => setContaDoMes(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial="" disabled={enviando} onClick={() => guardar(false)}>
                Manter a que está
              </Button>
              <Button type="button" disabled={enviando} onClick={() => guardar(true)}>
                Trocar
              </Button>
            </>
          }
        >
          <p className="break-words text-sm">{contaDoMes.frase}</p>
          <p className={`mt-2 text-sm ${texto2}`}>O papel fica guardado dos dois jeitos. O histórico do consumo tem uma conta por mês.</p>
        </Dialogo>
      )}
      {texto && <DialogoDoTexto mandar={texto} aoFechar={() => setTexto(null)} />}
      {saindo && (
        <Dialogo
          titulo="Sair sem guardar?"
          alerta
          largura="sm"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial="" onClick={() => setSaindo(false)}>
                Continuar aqui
              </Button>
              <Button type="button" onClick={() => (semArquivoAqui(origem) ? aoFechar() : descartar('Descartado. O arquivo não ficou guardado.'))}>
                Sair sem guardar
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {origem.de === 'mandado' ? 'O papel continua na caixa. O que você conferiu aqui se perde.' : origem.de === 'papel' ? 'O papel continua guardado. O que você mudou aqui se perde.' : 'O arquivo e o que você conferiu não ficam no Regem.'}
          </p>
        </Dialogo>
      )}
    </>
  );
}
