'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { toast } from '@/lib/toast';
import { apiLeitor } from '@/lib/api-leitor';
import { apiVencimentos, type CamposDoPapel, type OpcoesDeVencimentos, type PapelDetalhe, type PapelLido } from '@/lib/api-vencimentos';
import { A_FOLGA_FICA_LA } from '@/lib/fiscalizacao';
import { ACEITA_O_ARQUIVO, dataCheia, mensagemDoErro, tamanhoDoArquivo, ultimoDiaSeguro } from './partes';
import { RegraEmDuasLinhas } from './regra-da-cidade';

// VENCIMENTOS — "Guardar um papel" e "Editar" (a mesma gaveta; protótipo `mockups/regem-vencimentos.html`, aba "Guardar um
// papel"). O papel novo começa pela foto (fase V2): a loja, "Tirar foto" ou "Escolher arquivo", e a IA da empresa lê o papel
// UMA vez só para preencher os campos — nada é gravado na leitura. O que ela leu é proposta: a pessoa confere com o papel na
// mão ("Li … Confira com ele na mão") e só o "Guardar" grava, com o arquivo junto. A foto que não deu (sem a data, não é um
// papel da loja, a leitura parada ou no limite do dia) segue para os campos, com a foto junto. "Não tenho o papel aqui"
// pula a foto: só a data. O último dia seguro aparece enquanto se digita (o vencimento menos a folga que a DMS sugere — a
// loja muda a dela, VD-5). A regra da cidade (fase V3) mostra o prazo e a norma e sugere a folga: ela acompanha a loja e o
// tipo só enquanto a pessoa não mexeu no campo, e nunca toca no papel já guardado. O papel de saúde (exame, atestado) só
// guarda a pessoa e a data — o arquivo nunca entra (VD-9): lido como saúde, a foto sai da gaveta na hora. Na edição vai só
// o que mudou (o ausente mantém, V16). Com o leitor de documentos ligado, a foto e a leitura são dele (`leitor/`), e esta gaveta
// recebe o papel já lido que não tem campos próprios, ou o que vai ser guardado sem ler (`chegou`).

/** O que já chega escolhido (a loja do filtro; a loja e o tipo de um "Faltando"). */
export type Preenchido = { unidadeId?: string; tipo?: string };

/** O papel que vem do leitor de documentos: a loja, o arquivo e o que já foi lido entram direto nos campos. */
export type Chegou = {
  titulo: string;
  unidadeId: string;
  tipo?: string;
  arquivo: File | null;
  lido?: Extract<PapelLido, { situacao: 'lido' }>;
  /** Uma linha acima dos campos. */
  faixa?: string;
  /** O arquivo é o da caixa do presidente: já está no servidor, e a loja é a de quem mandou. */
  mandado?: { id: string; arquivo: string };
};

const LIMITE = 10 * 1024 * 1024;
const SO_FOTO = 'image/jpeg,image/png,image/webp';
const GRANDE_DEMAIS = 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.';
/** A mesma frase do servidor (`FRASES_DO_PAPEL_DE_SAUDE`, `leitura-do-papel.ts`). */
const SAUDE_DA_FOTO = {
  titulo: 'Este papel parece ser um exame ou atestado',
  texto: 'Papel de saúde não fica no Regem: a leitura parou aí e a foto não foi guardada. Anote só a data em que ele vence.',
};

type Feito = { id: string; nome: string; venceEm: string | null; avisoEm: string | null };
/** O papel novo: a foto, lendo, a foto que não deu (com o que fazer) e os campos. A edição vai direto aos campos. */
type Passo = 'foto' | 'lendo' | 'parou' | 'campos';
/** A foto que não deu: o título, o motivo e se dá para seguir digitando (com a foto junto). */
type Parou = { titulo: string; texto: string; digitar: boolean };
/** Uma linha acima dos campos, quando a leitura não preencheu (parada, limite do dia, sem a IA). */
type Faixa = { texto: string };

/** "a parte de baixo saiu tremida" → "A parte de baixo saiu tremida." */
function frase(t: string): string {
  const s = t.trim().replace(/[.!]+$/, '');
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}.` : '';
}

/** A linha acima dos campos do papel que veio do leitor: a que ele disse ou o motivo da data que não saiu na leitura. */
function faixaDoQueChegou(c: Chegou | undefined): Faixa | null {
  if (c?.faixa) return { texto: c.faixa };
  const { lido } = c ?? {};
  return lido && !lido.venceEm && lido.motivo ? { texto: `${frase(lido.motivo)} Digite a data, se o papel tiver uma.` } : null;
}

export function GavetaGuardar({
  opcoes,
  editar,
  preenchido,
  chegou,
  comFiscalizacao = false,
  aoVoltarAoLeitor,
  aoFechar,
  aoGuardar,
  aoVerNaLista,
}: {
  opcoes: OpcoesDeVencimentos;
  editar?: PapelDetalhe;
  preenchido?: Preenchido;
  chegou?: Chegou;
  /** Com a Fiscalização ligada, é ela que conta o dia seguro do auto de infração. */
  comFiscalizacao?: boolean;
  /** Com o papel que veio do leitor: "Voltar" às fotos dele, ou outro papel do começo. */
  aoVoltarAoLeitor?: (outroPapel: boolean) => void;
  aoFechar: () => void;
  aoGuardar: () => void;
  aoVerNaLista: (id: string) => void;
}) {
  const presidente = opcoes.nivel === 'presidente';
  const lojaInicial = editar?.unidadeId ?? chegou?.unidadeId ?? preenchido?.unidadeId ?? (opcoes.lojas.length === 1 ? opcoes.lojas[0].id : '');
  const [unidadeId, setUnidadeId] = useState(lojaInicial);
  const tipoQueChegou = opcoes.tipos.find((t) => t.tipo === (chegou?.tipo ?? chegou?.lido?.tipo));
  const [tipo, setTipo] = useState(editar?.tipo ?? tipoQueChegou?.tipo ?? preenchido?.tipo ?? '');
  const [nome, setNome] = useState(editar && editar.categoria !== 'saude' ? editar.nome : '');
  const [numero, setNumero] = useState(editar?.numero ?? chegou?.lido?.numero ?? '');
  const [orgao, setOrgao] = useState(editar?.orgao ?? chegou?.lido?.orgao ?? '');
  const [venceEm, setVenceEm] = useState(editar?.venceEm ?? chegou?.lido?.venceEm ?? '');
  const tipoEscolhido = opcoes.tipos.find((t) => t.tipo === tipo) ?? null;
  /** A regra da cidade daquela loja para aquele papel (na edição, a que veio com o papel) e a folga que a DMS sugere. */
  const regraDe = (lojaId: string, t: string) => (editar ? (editar.regra ?? null) : (opcoes.lojas.find((l) => l.id === lojaId)?.regras?.[t] ?? null));
  const folgaSugerida = (lojaId: string, t: string): number | null =>
    editar ? editar.folgaDaDms : (regraDe(lojaId, t)?.folga ?? opcoes.tipos.find((x) => x.tipo === t)?.folga ?? null);
  const [folga, setFolga] = useState(editar ? String(editar.folgaDias) : String(folgaSugerida(lojaInicial, tipo) ?? ''));
  const [mexeuNaFolga, setMexeuNaFolga] = useState(!!editar);
  const [quemCuidaId, setQuemCuidaId] = useState(editar?.quemCuidaId ?? '');
  const [quemAbre, setQuemAbre] = useState<'loja' | 'presidente'>(editar?.quemAbre ?? (tipoQueChegou?.soPresidente ? 'presidente' : 'loja'));
  const [colaboradorId, setColaboradorId] = useState(editar?.colaboradorId ?? '');
  const [observacao, setObservacao] = useState(editar?.observacao ?? '');
  const [arquivo, setArquivo] = useState<File | null>(chegou?.arquivo ?? null);
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState<Feito | null>(null);
  const [passo, setPasso] = useState<Passo>(editar || chegou ? 'campos' : 'foto');
  const [parou, setParou] = useState<Parou | null>(null);
  const [faixa, setFaixa] = useState<Faixa | null>(() => faixaDoQueChegou(chegou));
  /** O que a leitura viu da data (a dica "Li … Confira com ele na mão"). */
  const [lido, setLido] = useState<{ dataEscrita: string; ondeLeu: string | null } | null>(
    chegou?.lido?.venceEm && chegou.lido.dataEscrita ? { dataEscrita: chegou.lido.dataEscrita, ondeLeu: chegou.lido.ondeLeu } : null,
  );
  const [saudeDaFoto, setSaudeDaFoto] = useState(false);
  /** Só a leitura mais nova vale (V64); fechar a gaveta descarta a que estava em curso. */
  const vez = useRef(0);
  useEffect(
    () => () => {
      vez.current += 1;
    },
    [],
  );
  const foto = useRef<HTMLInputElement>(null);
  const doArquivo = useRef<HTMLInputElement>(null);
  const ids = {
    loja: useId(),
    lojaFoto: useId(),
    tipo: useId(),
    nome: useId(),
    numero: useId(),
    orgao: useId(),
    vence: useId(),
    folga: useId(),
    quem: useId(),
    abre: useId(),
    pessoa: useId(),
    obs: useId(),
    arquivo: useId(),
    fotoRotulo: useId(),
  };

  const saude = tipoEscolhido?.categoria === 'saude';
  const reservado = !!tipoEscolhido?.soPresidente;
  const contaLa = comFiscalizacao && tipo === 'auto_infracao';
  const pessoas = useMemo(() => opcoes.pessoas.filter((p) => !p.unidadeId || !unidadeId || p.unidadeId === unidadeId), [opcoes.pessoas, unidadeId]);
  const folgaN = /^\d{1,3}$/.test(folga.trim()) ? Number(folga.trim()) : null;
  const folgaRuim = folga.trim() !== '' && (folgaN === null || folgaN > 365);
  const seguro = venceEm && folgaN !== null && !folgaRuim ? ultimoDiaSeguro(venceEm, folgaN) : null;
  const grande = !!arquivo && arquivo.size > LIMITE;
  /** O papel da caixa do presidente: a loja e o arquivo já estão no servidor. */
  const daCaixa = chegou?.mandado ?? null;
  const titulo = chegou?.titulo ?? 'Guardar um papel';
  const lojaNome = opcoes.lojas.find((l) => l.id === unidadeId)?.nome ?? editar?.loja ?? '';

  const regra = regraDe(unidadeId, tipo);
  const sugerida = folgaSugerida(unidadeId, tipo);
  /** A folga acompanha a loja e o tipo enquanto a pessoa não mexeu nela. */
  const acompanharFolga = (lojaId: string, t: string) => {
    if (!mexeuNaFolga) setFolga(String(folgaSugerida(lojaId, t) ?? ''));
  };
  const escolherLoja = (v: string) => {
    setUnidadeId(v);
    acompanharFolga(v, tipo);
  };
  const escolherTipo = (v: string) => {
    setTipo(v);
    const t = opcoes.tipos.find((x) => x.tipo === v);
    acompanharFolga(unidadeId, v);
    if (t?.soPresidente) setQuemAbre('presidente');
    if (t?.categoria === 'saude') setArquivo(null);
    else setSaudeDaFoto(false);
  };

  /** O que a leitura devolveu vira proposta nos campos (nada foi gravado). */
  const aplicar = (r: PapelLido) => {
    if (r.situacao === 'saude') {
      // VD-9: o papel de saúde não fica — a foto sai da gaveta e só a data pode ser anotada.
      setArquivo(null);
      setSaudeDaFoto(true);
      if (opcoes.tipos.some((t) => t.tipo === 'saude')) escolherTipo('saude');
      setPasso('campos');
      return;
    }
    if (r.situacao === 'so_presidente') {
      setArquivo(null);
      setParou({ titulo: 'Este papel fica com o presidente', texto: r.motivo, digitar: false });
      setPasso('parou');
      return;
    }
    if (r.situacao === 'nao_e_papel') {
      setParou({
        titulo: 'Esta foto não parece um papel da loja',
        texto: `${r.motivo ? `${frase(r.motivo)} ` : ''}Você pode tirar outra foto, com o papel inteiro e de frente, ou digitar os campos.`,
        digitar: true,
      });
      setPasso('parou');
      return;
    }
    if (r.situacao === 'sem_leitura') {
      setFaixa({ texto: r.motivo });
      setPasso('campos');
      return;
    }
    // Lido: o tipo que a foto mostra entra só se a pessoa ainda não escolheu (o "Faltando" já chega com o dele).
    if (!tipo && opcoes.tipos.some((t) => t.tipo === r.tipo)) escolherTipo(r.tipo);
    if (r.numero) setNumero(r.numero);
    if (r.orgao) setOrgao(r.orgao);
    if (r.venceEm) setVenceEm(r.venceEm);
    setLido(r.venceEm && r.dataEscrita ? { dataEscrita: r.dataEscrita, ondeLeu: r.ondeLeu } : null);
    if (!r.venceEm && r.motivo) {
      setParou({ titulo: 'Não consegui ler a data deste papel', texto: `${frase(r.motivo)} Você pode tirar outra foto ou digitar a data.`, digitar: true });
      setPasso('parou');
      return;
    }
    setPasso('campos');
  };

  const lerAFoto = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > LIMITE) {
      toast.error(GRANDE_DEMAIS);
      return;
    }
    const minha = ++vez.current;
    setArquivo(f);
    setParou(null);
    setFaixa(null);
    setLido(null);
    setSaudeDaFoto(false);
    setPasso('lendo');
    try {
      const r = await apiVencimentos.ler(unidadeId || undefined, f);
      if (minha === vez.current) aplicar(r);
    } catch (e) {
      if (minha !== vez.current) return;
      toast.error(mensagemDoErro(e, 'Não deu para ler a foto agora. Tente de novo.'));
      setArquivo(null);
      setPasso('foto');
    }
  };

  const falta = (() => {
    if (!editar && !unidadeId) return 'Escolha a loja do papel.';
    if (!tipoEscolhido) return 'Escolha que papel é.';
    if (folgaRuim) return 'Quantos dias antes: um número de 0 a 365.';
    if (grande) return 'O arquivo passa de 10 MB.';
    if (saude && !colaboradorId) return 'Escolha de quem é o papel de saúde.';
    if (saude && !venceEm) return 'Escolha a data em que o papel de saúde vence.';
    if (!editar && !saude && !venceEm && !arquivo && !daCaixa) return 'Anote a data do papel ou escolha a foto.';
    return null;
  })();

  /** Os campos que vão: no novo, os preenchidos; na edição, só os que mudaram (o vazio apaga). */
  const campos = (): CamposDoPapel => {
    const c: CamposDoPapel = {};
    const por = <K extends keyof CamposDoPapel>(k: K, v: string, antes: string | null | undefined) => {
      if (editar) {
        if ((antes ?? '') !== v) c[k] = v as CamposDoPapel[K];
      } else if (v) c[k] = v as CamposDoPapel[K];
    };
    if (!editar) {
      c.unidadeId = unidadeId;
      c.tipo = tipo;
    }
    if (saude) {
      por('colaboradorId', colaboradorId, editar?.colaboradorId);
      por('venceEm', venceEm, editar?.venceEm);
    } else {
      por('nome', nome.trim(), editar ? editar.nome : '');
      por('numero', numero.trim(), editar?.numero);
      por('orgao', orgao.trim(), editar?.orgao);
      por('venceEm', venceEm, editar?.venceEm);
      por('observacao', observacao.trim(), editar?.observacao);
      if (presidente && !reservado) por('quemAbre', quemAbre, editar?.quemAbre ?? 'loja');
    }
    por('folgaDias', folga.trim(), editar ? String(editar.folgaDias) : '');
    por('quemCuidaId', quemCuidaId, editar?.quemCuidaId);
    return c;
  };

  const salvar = async () => {
    if (falta) return;
    setEnviando(true);
    try {
      const arq = saude ? null : arquivo;
      if (editar) {
        const r = await apiVencimentos.editar(editar.id, campos(), arq);
        toast.success(r.mudou.length ? 'Papel salvo.' : 'Nada mudou.');
        aoGuardar();
        aoVerNaLista(editar.id);
      } else if (daCaixa) {
        const { unidadeId: _daCaixa, ...resto } = campos();
        const r = await apiLeitor.guardar({ ...resto, mandadoId: daCaixa.id }, null);
        aoGuardar();
        setFeito({ id: r.id, nome: r.nome ?? tipoEscolhido?.nome ?? 'Papel', venceEm: r.venceEm, avisoEm: r.avisoEm ?? null });
      } else {
        const r = await apiVencimentos.guardar(campos(), arq);
        aoGuardar();
        setFeito({ id: r.id, nome: r.nome, venceEm: r.venceEm, avisoEm: r.avisoEm });
      }
    } catch (e) {
      toast.error(mensagemDoErro(e, 'Não deu para guardar o papel agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  };

  const recomecar = () => {
    if (aoVoltarAoLeitor) return aoVoltarAoLeitor(true);
    vez.current += 1;
    setFeito(null);
    setTipo('');
    setNome('');
    setNumero('');
    setOrgao('');
    setVenceEm('');
    setFolga('');
    setMexeuNaFolga(false);
    setQuemCuidaId('');
    setQuemAbre('loja');
    setColaboradorId('');
    setObservacao('');
    setArquivo(null);
    setParou(null);
    setFaixa(null);
    setLido(null);
    setSaudeDaFoto(false);
    setPasso('foto');
  };

  /** Voltar à foto: a loja e o que já foi digitado ficam; uma foto nova preenche por cima. */
  const voltarAFoto = () => {
    if (aoVoltarAoLeitor) return aoVoltarAoLeitor(false);
    vez.current += 1;
    setArquivo(null);
    setParou(null);
    setFaixa(null);
    setLido(null);
    setPasso('foto');
  };

  if (feito) {
    return (
      <Gaveta
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={daCaixa ? aoFechar : recomecar}>
              {daCaixa ? 'Fechar' : 'Guardar outro'}
            </Button>
            <Button type="button" onClick={() => aoVerNaLista(feito.id)}>
              Ver o papel
            </Button>
          </>
        }
      >
        <div className="rounded-md border-l-4 border-ok bg-ok/10 p-3 text-sm" role="status">
          <b className="block">{saude ? 'Data guardada. Nenhum papel foi salvo.' : `${feito.nome}: guardado`}</b>
          {feito.venceEm ? (
            <span className="block">
              Vence em {dataCheia(feito.venceEm)}.{feito.avisoEm ? ` Se ninguém resolver, o aviso sai em ${dataCheia(feito.avisoEm)}.` : ''}
            </span>
          ) : (
            <span className="block">Sem data de vencimento: fica guardado, sem aviso.</span>
          )}
        </div>
      </Gaveta>
    );
  }

  // ── O papel novo, antes dos campos: a foto, lendo e a foto que não deu ──
  if (passo !== 'campos') {
    const semLoja = !unidadeId;
    return (
      <Gaveta
        titulo="Guardar um papel"
        aoFechar={aoFechar}
        media
        rodape={
          passo === 'parou' ? (
            <Button type="button" variant="outline" onClick={voltarAFoto}>
              Voltar
            </Button>
          ) : undefined
        }
      >
        {passo === 'foto' && (
          <div className="space-y-5">
            {opcoes.lojas.length > 1 && (
              <section className="space-y-2">
                <h3 className="font-display text-base font-bold">De que loja é?</h3>
                <Label htmlFor={ids.lojaFoto} className="sr-only">
                  Loja
                </Label>
                <Select id={ids.lojaFoto} value={unidadeId} onChange={(e) => escolherLoja(e.target.value)}>
                  <option value="">Escolha a loja</option>
                  {opcoes.lojas.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.nome}
                    </option>
                  ))}
                </Select>
              </section>
            )}
            <section className="space-y-2" role="group" aria-labelledby={ids.fotoRotulo}>
              <h3 id={ids.fotoRotulo} className="font-display text-base font-bold">
                A foto ou o PDF
              </h3>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={semLoja} onClick={() => foto.current?.click()}>
                  Tirar foto
                </Button>
                <Button type="button" variant="outline" disabled={semLoja} onClick={() => doArquivo.current?.click()}>
                  Escolher arquivo
                </Button>
              </div>
              <input
                ref={foto}
                type="file"
                accept={SO_FOTO}
                capture="environment"
                className="hidden"
                aria-label="Tirar foto do papel"
                tabIndex={-1}
                onChange={(e) => {
                  void lerAFoto(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <input
                ref={doArquivo}
                type="file"
                accept={ACEITA_O_ARQUIVO}
                className="hidden"
                aria-label="Escolher a foto ou o PDF do papel"
                tabIndex={-1}
                onChange={(e) => {
                  void lerAFoto(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <p className={`text-sm ${texto2}`}>
                {semLoja
                  ? 'Escolha a loja primeiro.'
                  : 'Foto (JPG, PNG, WebP) ou PDF, até 10 MB. A IA da empresa lê o papel uma vez, só para preencher os campos: você confere tudo antes de guardar.'}
              </p>
              <p className="pt-2">
                <button
                  type="button"
                  className="min-h-11 rounded-sm text-left text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setPasso('campos')}
                >
                  Não tenho o papel aqui: quero só anotar a data
                </button>
              </p>
            </section>
          </div>
        )}

        {passo === 'lendo' && (
          <div className="space-y-3" aria-busy="true">
            <p className="text-sm" role="status">
              <b>Lendo o papel…</b> Leva uns segundos.
            </p>
            <div className="space-y-2" aria-hidden="true">
              <div className="h-4 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </div>
          </div>
        )}

        {passo === 'parou' && parou && (
          <div className="rounded-md border-l-4 border-warn bg-warn/10 p-3 text-sm" role="alert">
            <b className="block">{parou.titulo}</b>
            <span className="block break-words">{parou.texto}</span>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={voltarAFoto}>
                Tirar outra foto
              </Button>
              {parou.digitar && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setParou(null);
                    setPasso('campos');
                  }}
                >
                  Digitar os campos
                </Button>
              )}
            </div>
          </div>
        )}
      </Gaveta>
    );
  }

  return (
    <Gaveta
      titulo={editar ? `Editar: ${editar.nome}` : titulo}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <span className={`mr-auto self-center text-sm ${texto2}`}>{falta ?? 'Nada é guardado antes de você salvar.'}</span>
          <Button type="button" variant="outline" onClick={editar ? aoFechar : voltarAFoto}>
            {editar ? 'Cancelar' : daCaixa ? 'Deixar na caixa' : 'Voltar'}
          </Button>
          <Button type="button" disabled={!!falta || enviando} onClick={salvar}>
            {enviando ? 'Guardando…' : saude && !editar ? 'Guardar só a data' : editar ? 'Salvar' : 'Guardar'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {faixa && (
          <div className="rounded-md border-l-4 border-info bg-info/10 p-3 text-sm" role="status">
            <span className="block break-words">{faixa.texto}</span>
          </div>
        )}
        <section className="space-y-2">
          <h3 className="font-display text-base font-bold">{editar ? 'O papel' : lido ? 'O que eu li' : 'Que papel é e de que loja'}</h3>
          {editar ? (
            <p className="text-sm">
              {editar.categoriaNome} · {editar.loja}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {opcoes.lojas.length > 1 && !daCaixa && (
                <div className="space-y-1">
                  <Label htmlFor={ids.loja}>Loja</Label>
                  <Select id={ids.loja} value={unidadeId} onChange={(e) => escolherLoja(e.target.value)}>
                    <option value="">Escolha a loja</option>
                    {opcoes.lojas.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.nome}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor={ids.tipo}>Que papel é</Label>
                <Select id={ids.tipo} value={tipo} onChange={(e) => escolherTipo(e.target.value)}>
                  <option value="">Escolha o papel</option>
                  {opcoes.categorias
                    .filter((c) => !daCaixa || c.id !== 'saude')
                    .map((c) => (
                      <optgroup key={c.id} label={c.nome}>
                        {opcoes.tipos
                          .filter((t) => t.categoria === c.id)
                          .map((t) => (
                            <option key={t.tipo} value={t.tipo}>
                              {t.nome}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                </Select>
              </div>
            </div>
          )}
        </section>

        {saude ? (
          <section className="space-y-3">
            <div className="rounded-md border-l-4 border-info bg-info/10 p-3 text-sm" role="status">
              <b className="block">{saudeDaFoto ? SAUDE_DA_FOTO.titulo : 'Papel de saúde não fica no Regem'}</b>
              <span className="block">{saudeDaFoto ? SAUDE_DA_FOTO.texto : 'Exame e atestado não são guardados, nem a foto. Anote só de quem é e a data em que vence.'}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={ids.pessoa}>De quem é</Label>
                <Select id={ids.pessoa} value={colaboradorId} onChange={(e) => setColaboradorId(e.target.value)}>
                  <option value="">Escolha a pessoa</option>
                  {pessoas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={ids.vence}>Vence em</Label>
                <Input id={ids.vence} type="date" value={venceEm} onChange={(e) => setVenceEm(e.target.value)} />
              </div>
            </div>
            <p className={`text-sm ${texto2}`}>Na lista, aparece só "Papel de saúde" e a data, sem dizer qual exame.</p>
          </section>
        ) : (
          tipoEscolhido && (
            <>
              <section className="space-y-2">
                <h3 className="font-display text-base font-bold">A foto ou o PDF</h3>
                {!daCaixa && (
                  <>
                    <Label htmlFor={ids.arquivo}>{editar?.arquivo || arquivo ? 'Trocar o arquivo (opcional)' : 'O papel (opcional)'}</Label>
                    <Input id={ids.arquivo} type="file" accept={ACEITA_O_ARQUIVO} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
                  </>
                )}
                <p className={`text-xs break-words ${grande ? 'font-bold text-foreground' : texto2}`} role={grande ? 'alert' : undefined}>
                  {daCaixa
                    ? `O arquivo é o que a gerência mandou: ${daCaixa.arquivo}.`
                    : grande
                      ? GRANDE_DEMAIS
                      : arquivo
                        ? `${arquivo.name} · ${tamanhoDoArquivo(arquivo.size)}${editar ? '' : ' · vai junto ao guardar'}`
                        : editar?.arquivo
                          ? `Guardado: ${editar.arquivo.nome}. Sem arquivo novo, ele continua.`
                          : 'Foto (JPG, PNG, WebP) ou PDF, até 10 MB. Não tem o papel aqui? Anote só a data e guarde a foto depois.'}
                </p>
              </section>

              <section className="space-y-3">
                <h3 className="font-display text-base font-bold">O que está escrito no papel</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor={ids.nome}>Nome do papel</Label>
                    <Input id={ids.nome} value={nome} maxLength={120} placeholder={tipoEscolhido.nome} onChange={(e) => setNome(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={ids.numero}>Número</Label>
                    <Input id={ids.numero} value={numero} maxLength={80} onChange={(e) => setNumero(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={ids.orgao}>Órgão ou empresa</Label>
                    <Input id={ids.orgao} value={orgao} maxLength={120} onChange={(e) => setOrgao(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={ids.vence}>Vence em</Label>
                    <Input id={ids.vence} type="date" value={venceEm} onChange={(e) => setVenceEm(e.target.value)} />
                  </div>
                </div>
                {lido ? (
                  <p className="break-words text-sm" role="status">
                    Li &quot;{lido.dataEscrita}&quot;{lido.ondeLeu ? ` ${lido.ondeLeu}` : ''}. Confira com ele na mão.
                  </p>
                ) : (
                  <p className={`text-sm ${texto2}`}>Sem data de vencimento (papel sem validade), deixe em branco: fica guardado, sem aviso.</p>
                )}
              </section>
            </>
          )
        )}

        {tipoEscolhido && regra && (
          <section className="space-y-2">
            <h3 className="font-display text-base font-bold">A regra da cidade</h3>
            <RegraEmDuasLinhas regra={regra} />
            {regra.observacao && <p className="text-sm">{regra.observacao}</p>}
            <p className={`text-sm ${texto2}`}>Vale a data escrita no papel. A regra só ajuda a conferir.</p>
          </section>
        )}

        {tipoEscolhido && contaLa && (
          <section className="space-y-2">
            <h3 className="font-display text-base font-bold">O último dia seguro</h3>
            <p className={`text-sm ${texto2}`}>{A_FOLGA_FICA_LA}</p>
          </section>
        )}
        {tipoEscolhido && !contaLa && (
          <section className="space-y-2">
            <h3 className="font-display text-base font-bold">O último dia seguro</h3>
            {seguro ? (
              <p className="text-sm">
                <b className="font-mono">{dataCheia(seguro)}</b>, {folgaN} {folgaN === 1 ? 'dia' : 'dias'} antes.
                {sugerida === null ? '' : folgaN === sugerida ? ' É a folga que a DMS sugere para este papel.' : ` A DMS sugere ${sugerida}.`}
              </p>
            ) : (
              <p className={`text-sm ${texto2}`}>É o vencimento menos o tempo de resolver. Aparece aqui quando houver a data.</p>
            )}
            <div className="max-w-48 space-y-1">
              <Label htmlFor={ids.folga}>Quantos dias antes</Label>
              <Input
                id={ids.folga}
                type="number"
                inputMode="numeric"
                min={0}
                max={365}
                step={1}
                value={folga}
                onChange={(e) => {
                  setFolga(e.target.value);
                  setMexeuNaFolga(e.target.value !== '');
                }}
              />
            </div>
          </section>
        )}

        {tipoEscolhido && (
          <section className="space-y-3">
            <h3 className="font-display text-base font-bold">{saude ? 'Quem cuida' : 'Quem cuida e quem abre'}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={ids.quem}>Quem cuida</Label>
                <Select id={ids.quem} value={quemCuidaId} onChange={(e) => setQuemCuidaId(e.target.value)}>
                  <option value="">Ninguém escolhido</option>
                  {pessoas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </Select>
              </div>
              {!saude && presidente && (
                <div className="space-y-1">
                  <Label htmlFor={ids.abre}>Quem abre o arquivo</Label>
                  <Select id={ids.abre} value={reservado ? 'presidente' : quemAbre} disabled={reservado} onChange={(e) => setQuemAbre(e.target.value === 'presidente' ? 'presidente' : 'loja')}>
                    <option value="loja">{lojaNome ? `Presidente, C&O e o gerente da ${lojaNome}` : 'Presidente, C&O e o gerente da loja'}</option>
                    <option value="presidente">Só presidente e C&O</option>
                  </Select>
                </div>
              )}
            </div>
            {!saude && presidente && (
              <p className={`text-sm ${texto2}`}>Contrato, seguro, auto de infração e papel de sócio já nascem em "Só presidente e C&O".</p>
            )}
            {!saude && (
              <div className="space-y-1">
                <Label htmlFor={ids.obs}>Observação</Label>
                <textarea
                  id={ids.obs}
                  value={observacao}
                  maxLength={1000}
                  rows={3}
                  onChange={(e) => setObservacao(e.target.value)}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            )}
          </section>
        )}
      </div>
    </Gaveta>
  );
}
