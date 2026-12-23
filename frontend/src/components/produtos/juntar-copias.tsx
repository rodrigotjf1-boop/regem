'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Merge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { ListaDados, NomeComApoio, Selo, brl } from '@/components/ui/lista';
import { api, ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import {
  ROTULO_DO_CANAL,
  comoDesfazer,
  depoisDaReleitura,
  emLista,
  fraseDasRecorrencias,
  precosQueMudam,
  textoDoUso,
  type ParParaJuntar,
  type UsoDaCopia,
} from '@/lib/produto-varias-categorias';

// "JUNTAR A CÓPIA AO ORIGINAL" (mig 610; protótipo `mockups/regem-produto-varias-categorias.html`, aba "Juntar cópias", VC-8).
// Antes do "Também aparece em", a loja duplicava o produto para pô-lo em outra categoria, e a cópia nascia sem código PDV (a venda
// se dividia e a cópia não ligava ao iFood nem à 99). A faixa diz quantas cópias o Regem achou; a gaveta lista cada uma com o
// original; "Juntar ao original" pergunta antes, em diálogo, com o que acontece — o efeito que o SERVIDOR calculou (as categorias
// que entram, o canal que o original passa a vender), mandado de volta no pedido para o servidor conferir (V141). A cópia fica
// INATIVA e nunca é apagada.

export type { ParParaJuntar };

const comCodigo = (p: ParParaJuntar['original']) => `${p.nome}${p.codigo ? ` (${p.codigo})` : ''}`;

function Diferencas({ par }: { par: ParParaJuntar }) {
  if (par.usos.length)
    return (
      <Selo tom="critico" quebrar>
        {`usada em ${emLista(par.usos.map(textoDoUso))}`}
      </Selo>
    );
  const difs: string[] = [];
  for (const m of precosQueMudam(par.copia, par.original)) difs.push(`preço no ${m.onde}: ${brl(m.copia)} × ${brl(m.original)}`);
  if ((par.copia.fichaId ?? null) !== (par.original.fichaId ?? null)) difs.push('ficha técnica diferente');
  for (const c of par.efeito.canaisLigadosNoOriginal) difs.push(`o original não vende no ${ROTULO_DO_CANAL[c]}`);
  if (!difs.length)
    return (
      <Selo tom="ok" quebrar>
        nenhuma
      </Selo>
    );
  return (
    <div className="flex flex-wrap gap-1">
      {difs.map((d) => (
        <Selo key={d} tom="aviso" quebrar>
          {d}
        </Selo>
      ))}
    </div>
  );
}

type Recusa = { par: ParParaJuntar; usos: UsoDaCopia[] };

/**
 * A faixa de Cadastros › Cardápio com as cópias para juntar (some quando não há nenhuma). `versao` muda quando a lista de
 * produtos muda (salvar, duplicar): a faixa relê. `aoJuntar` recarrega os produtos da tela.
 */
export function JuntarCopias({ versao, aoJuntar }: { versao: number; aoJuntar: () => void }) {
  const [pares, setPares] = useState<ParParaJuntar[] | null>(null);
  const [bloqueado, setBloqueado] = useState<string | null>(null);
  const [falhaNaLeitura, setFalhaNaLeitura] = useState<string | null>(null);
  const [aberta, setAberta] = useState(false);
  const [confirmar, setConfirmar] = useState<ParParaJuntar | null>(null);
  const [porQue, setPorQue] = useState<Recusa | null>(null);
  const [juntando, setJuntando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const leitura = useRef(0);

  /** Relê a lista. Devolve a lista nova, ou `null` se não deu para ler (a da tela continua, marcada como possivelmente velha). */
  const ler = useCallback(async (): Promise<ParParaJuntar[] | null> => {
    const minha = ++leitura.current;
    try {
      const r = await api.copiasParaJuntar();
      const lista = (Array.isArray(r?.pares) ? r.pares : []) as ParParaJuntar[];
      if (minha === leitura.current) {
        setPares(lista);
        setBloqueado(typeof r?.juntarBloqueado === 'string' ? r.juntarBloqueado : null);
        setFalhaNaLeitura(null);
      }
      return lista;
    } catch (e) {
      // A faixa é uma sugestão: sem a PRIMEIRA leitura ela não aparece. Depois, a lista que está na tela fica (V37), com o
      // aviso de que pode estar velha — nada some calado.
      if (minha === leitura.current)
        setFalhaNaLeitura(
          `Não deu para atualizar a lista de cópias agora (${e instanceof Error ? e.message : 'sem resposta'}). Ela pode estar velha.`,
        );
      return null;
    }
  }, []);
  useEffect(() => {
    void ler();
  }, [ler, versao]);

  // A lista esvaziou (a última cópia foi juntada, ou deixou de ser cópia): nada do que estava aberto volta sozinho depois.
  const vazia = !pares?.length;
  useEffect(() => {
    if (!vazia) return;
    setAberta(false);
    setConfirmar(null);
    setPorQue(null);
    setErro(null);
  }, [vazia]);

  async function juntar(par: ParParaJuntar) {
    setJuntando(true);
    setErro(null);
    try {
      const r = await api.juntarAoOriginal(par.copia.id, par.original.id, {
        categoriasAcrescentadas: par.efeito.categoriasAcrescentadas.map((c) => c.id),
        canaisLigadosNoOriginal: par.efeito.canaisLigadosNoOriginal,
        // As encomendas recorrentes que o diálogo mostrou (V141): se outra entrou no meio, o servidor devolve o efeito de agora.
        recorrenciasTrocadas: (par.efeito.recorrenciasTrocadas ?? []).map((x) => x.id),
      });
      setConfirmar(null);
      const cats = par.efeito.categoriasAcrescentadas.map((c) => c.nome);
      const nRecs = r?.recorrenciasTrocadas?.length ?? 0;
      toast.success(
        `Juntado${r?.repetido ? ' (já estava feito)' : ''}. ${
          cats.length ? `${emLista(cats)} agora mostra${cats.length > 1 ? 'm' : ''}` : `${par.copia.categoriaNome ?? 'A categoria da cópia'} já mostrava`
        } ${comCodigo(par.original)}. A cópia foi inativada e continua em Cadastros, com as vendas dela.${
          nRecs ? ` ${nRecs === 1 ? 'A encomenda recorrente passou' : `As ${nRecs} encomendas recorrentes passaram`} a levar o original.` : ''
        }`,
        8000,
      );
      aoJuntar();
      await ler();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const msg = e instanceof Error ? e.message : 'Não foi possível juntar agora. Tente de novo.';
      if (code === 'COPIA_EM_USO') {
        const usos = ((e as ApiError).details as { usos?: UsoDaCopia[] } | undefined)?.usos;
        setConfirmar(null);
        const lista = await ler();
        const atual = depoisDaReleitura(lista, par.copia.id).par ?? par;
        setPorQue({ par: atual, usos: Array.isArray(usos) && usos.length ? usos : atual.usos });
      } else if (code === 'JUNTAR_MUDOU') {
        // O diálogo passa a mostrar o que o "Juntar" faz AGORA; a pessoa confere de novo antes de juntar.
        const lista = await ler();
        const atual = depoisDaReleitura(lista, par.copia.id).par;
        if (atual) {
          setConfirmar(atual);
          setErro(`${msg} O que está acima já é o de agora.`);
        } else {
          setConfirmar(null);
          toast.error(msg, 12000);
        }
      } else if (code === 'COPIA_MUDOU' || code === 'SERVIDOR_DA_LOJA_ATRASADO' || code === 'JUNTAR_SO_NA_NUVEM') {
        // JUNTAR_SO_NA_NUVEM: aberto pelo servidor da loja — o "Juntar" é feito pelo Regem na internet (a frase diz onde).
        setConfirmar(null);
        if (code !== 'COPIA_MUDOU') setBloqueado(msg);
        toast.error(msg, 12000);
        await ler();
      } else {
        setErro(msg);
      }
    } finally {
      setJuntando(false);
    }
  }

  if (vazia) return null;
  const n = pares!.length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info/40 bg-info/10 px-4 py-3 text-sm" role="status">
        <p className="min-w-0 flex-1 basis-64">
          <b>
            {n === 1
              ? '1 produto sem código PDV tem o nome de um produto com código, em outra categoria.'
              : `${n} produtos sem código PDV têm o nome de um produto com código, em outra categoria.`}
          </b>{' '}
          Parece{n === 1 ? '' : 'm'} cópia{n === 1 ? '' : 's'} feita{n === 1 ? '' : 's'} para aparecer em mais de uma categoria — as vendas
          ficam fora do original.
        </p>
        <Button type="button" size="sm" onClick={() => setAberta(true)}>
          Ver as cópias
        </Button>
        {falhaNaLeitura && (
          <p className="w-full text-xs text-secondary-foreground" role="alert">
            {falhaNaLeitura}
          </p>
        )}
      </div>

      {aberta && (
        <Gaveta titulo={`Cópias para juntar · ${n}`} aoFechar={() => setAberta(false)} larga>
          <p className="mb-3 text-sm text-secondary-foreground">
            Produto sem código, ainda à venda no balcão ou no cardápio digital, com o mesmo nome (sem &quot;(cópia)&quot;, sem acento e
            sem caixa) de UM produto com código, em outra categoria.
          </p>
          {bloqueado && (
            <p className="mb-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="alert">
              {bloqueado}
            </p>
          )}
          {falhaNaLeitura && (
            <p className="mb-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="alert">
              {falhaNaLeitura}
            </p>
          )}
          <ListaDados<ParParaJuntar>
            legenda="Cópias sem código e o original de cada uma"
            linhas={pares!}
            chave={(p) => p.copia.id}
            nome={(p) => p.copia.nome}
            colunas={[
              { titulo: 'Cópia (sem código)', celula: (p) => <NomeComApoio nome={p.copia.nome} /> },
              { titulo: 'Categoria da cópia', celula: (p) => p.copia.categoriaNome ?? '—' },
              {
                titulo: 'Original',
                celula: (p) => (
                  <NomeComApoio
                    nome={
                      <>
                        {p.original.nome}
                        {p.original.codigo && <span className="font-mono font-normal"> · {p.original.codigo}</span>}
                      </>
                    }
                    apoio={p.original.categoriaNome ?? undefined}
                  />
                ),
              },
              { titulo: 'Diferenças', celula: (p) => <Diferencas par={p} /> },
            ]}
            acoes={(p) =>
              p.usos.length
                ? [{ rotulo: 'Por que não dá', icone: HelpCircle, aoClicar: (r) => setPorQue({ par: r, usos: r.usos }) }]
                : bloqueado
                  ? []
                  : [
                      {
                        rotulo: 'Juntar ao original',
                        icone: Merge,
                        tom: 'primaria',
                        aoClicar: (r) => {
                          setErro(null);
                          setConfirmar(r);
                        },
                      },
                    ]
            }
          />
        </Gaveta>
      )}

      {confirmar && (
        <Dialogo
          titulo="Juntar a cópia ao original?"
          aoFechar={() => !juntando && setConfirmar(null)}
          largura="md"
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setConfirmar(null)} disabled={juntando}>
                Cancelar
              </Button>
              <Button type="button" onClick={() => void juntar(confirmar)} disabled={juntando}>
                {juntando ? 'Juntando…' : 'Juntar'}
              </Button>
            </>
          }
        >
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>
              {confirmar.efeito.categoriasAcrescentadas.length ? (
                <>
                  <b>{emLista(confirmar.efeito.categoriasAcrescentadas.map((c) => c.nome))}</b>{' '}
                  {confirmar.efeito.categoriasAcrescentadas.length > 1 ? 'passam' : 'passa'} a ser &quot;Também aparece em&quot; do{' '}
                  <b>{comCodigo(confirmar.original)}</b>.
                </>
              ) : (
                <>
                  O <b>{comCodigo(confirmar.original)}</b> já aparece em {confirmar.copia.categoriaNome ?? 'na categoria da cópia'}: nenhuma
                  categoria nova.
                </>
              )}
            </li>
            {confirmar.efeito.canaisLigadosNoOriginal.map((c) => (
              <li key={c}>
                A cópia vendia no <b>{ROTULO_DO_CANAL[c]}</b> e o original não; ao juntar, o original passa a vender no{' '}
                <b>{ROTULO_DO_CANAL[c]}</b> (em todas as categorias dele).
              </li>
            ))}
            <li>
              A cópia <b>{confirmar.copia.nome}</b> fica <b>inativa</b>: sai do balcão, do garçom, do cardápio digital, do QR da mesa, do
              atendente e do totem — e <b>não é apagada</b>. As vendas dela continuam nos relatórios, com o nome dela.
            </li>
            <li>
              Daqui para frente, quem pede em {confirmar.copia.categoriaNome ?? 'essa categoria'} leva o{' '}
              {confirmar.original.codigo ?? confirmar.original.nome}: a venda soma no original e liga ao iFood e à 99.
            </li>
            {fraseDasRecorrencias(confirmar) && <li>{fraseDasRecorrencias(confirmar)}</li>}
          </ol>
          {precosQueMudam(confirmar.copia, confirmar.original).length > 0 && (
            <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
              Na categoria {confirmar.copia.categoriaNome ?? 'da cópia'} o preço passa a ser o do original:{' '}
              {precosQueMudam(confirmar.copia, confirmar.original).map((m, i, todos) => (
                <span key={m.onde}>
                  <b>{brl(m.original)}</b> no {m.onde} (a cópia custava {brl(m.copia)}){i < todos.length - 1 ? '; ' : '.'}
                </span>
              ))}
            </p>
          )}
          <p className="mt-3 text-xs text-secondary-foreground">{comoDesfazer(confirmar)}</p>
          {erro && (
            <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
              {erro}
            </p>
          )}
        </Dialogo>
      )}

      {porQue && (
        <Dialogo
          titulo="Esta cópia ainda não dá para juntar"
          aoFechar={() => setPorQue(null)}
          rodape={
            <Button type="button" onClick={() => setPorQue(null)}>
              Entendi
            </Button>
          }
        >
          <p className="text-sm">
            <b>{porQue.par.copia.nome}</b> ainda é usada em:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {porQue.usos.map((u) => (
              <li key={`${u.tipo}-${u.id}`}>{textoDoUso(u)}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            Inativar a cópia não a tira desses lugares: eles seguiriam apontando para ela (a venda do combo baixaria o estoque pela cópia;
            a sugestão e o prêmio sumiriam). Troque a cópia pelo <b>{comCodigo(porQue.par.original)}</b> em cada um
            {porQue.usos.some((u) => u.tipo === 'encomenda_recorrente') ? ' (na encomenda recorrente, ajuste o original, como a linha diz)' : ''} e
            volte aqui.
          </p>
        </Dialogo>
      )}
    </>
  );
}
