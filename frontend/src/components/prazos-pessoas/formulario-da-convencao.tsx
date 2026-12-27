'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { CampoDoCatalogo } from '@/lib/api-leitor';
import { itemNovo, itensAoAbrir, itensDoCorpo, outrosItens, type ItemNoFormulario } from '@/lib/convencao-no-formulario';
import { campoDaChave, campoDaRecusa, partesParaPreencher } from '@/lib/ficha-do-papel';
import type { ConvencaoGravada, ConvencaoNaTela, FormularioDaConvencao as Formulario, ItemNaTela, SindicatoNaTela } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Caixa } from '@/components/vencimentos/leitor/campo-da-ficha';
import { Acrescentar } from '@/components/vencimentos/leitor/conferir-o-papel';
import { Faixa } from './pecas';
import { doErro, useEnvio } from './use-envio';

// GUARDAR OU MUDAR A CONVENÇÃO (DP-9 e DP-10): o nome, o papel de Vencimentos, as lojas que a seguem e o que ela diz. O que o leitor tirou do
// papel aparece só para ler, e se corrige no papel; aqui se preenche o que ele não trouxe, com a cláusula de cada item. Gravar não faz nada
// valer: isso é da conferência, campo a campo.

const ONDE_DOS_ITENS = 'convencao-itens';

function DoPapel({ itens }: { itens: readonly ItemNaTela[] }) {
  return (
    <dl className="space-y-2 rounded-md border border-border bg-secondary/50 p-3 text-sm">
      {itens.map((i) => (
        <div key={i.chave} className="min-w-0">
          <dt className={`font-bold ${texto2}`}>{i.nome}</dt>
          <dd className="break-words">
            {i.valor}
            <span className={`block text-xs ${texto2}`}>{i.onde ? `${i.onde}, no papel` : 'No papel'}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Item({ i, doPapel, recusa, aoMudar, aoTirar }: { i: ItemNoFormulario; doPapel: string | null; recusa: string | null; aoMudar: (novo: ItemNoFormulario) => void; aoTirar: () => void }) {
  const base = useId();
  const partes = partesParaPreencher(i.campo);
  const uma = partes.length === 1;
  const idErro = `${base}-erro`;
  const descrita = recusa ? idErro : undefined;
  return (
    <li id={`item-${i.chave}`} className="scroll-my-4 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0">
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-bold">{i.rotulo}</legend>
        {doPapel && <p className={`break-words text-sm ${texto2}`}>O papel já diz isto, e é o dele que vale: {doPapel}</p>}
        <div className={cn('grid grid-cols-1 gap-3', !uma && 'sm:grid-cols-2')}>
          {partes.map((p) => (
            <div key={p.chave} className="min-w-0 space-y-1">
              <Label htmlFor={`${base}-${p.chave}`} className={uma && p.nome === i.rotulo ? 'sr-only' : undefined}>
                {p.nome}
              </Label>
              <Caixa
                id={`${base}-${p.chave}`}
                parte={p}
                valor={i.textos[p.chave] ?? ''}
                ruim={!!recusa}
                descrita={descrita}
                aoMudar={(v) => aoMudar({ ...i, textos: { ...i.textos, [p.chave]: v } })}
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-32 space-y-1 sm:max-w-48">
            <Label htmlFor={`${base}-clausula`}>Cláusula</Label>
            <Input id={`${base}-clausula`} value={i.clausula} maxLength={60} autoComplete="off" aria-describedby={descrita} onChange={(e) => aoMudar({ ...i, clausula: e.target.value })} />
          </div>
          <div className="min-w-0 flex-1 basis-20 space-y-1 sm:max-w-28">
            <Label htmlFor={`${base}-pagina`}>Página</Label>
            <Input id={`${base}-pagina`} value={i.pagina} maxLength={4} inputMode="numeric" autoComplete="off" aria-describedby={descrita} onChange={(e) => aoMudar({ ...i, pagina: e.target.value })} />
          </div>
          <Button type="button" variant="outline" aria-label={`Tirar: ${i.rotulo}`} onClick={aoTirar}>
            Tirar
          </Button>
        </div>
        {recusa && (
          <p id={idErro} role="alert" className="break-words text-sm font-semibold text-destructive">
            {recusa}
          </p>
        )}
      </fieldset>
    </li>
  );
}

function irAoItem(chave: string | null): void {
  if (chave) document.getElementById(`item-${chave}`)?.querySelector<HTMLElement>('input, select, textarea')?.focus();
}

/** Cada item no grupo do campo dele, na ordem em que a ficha os mostra. */
const doGrupo = <T extends { chave: string }>(itens: readonly T[], campos: readonly CampoDoCatalogo[]): T[] => itens.filter((i) => campoDaChave(campos, i.chave));

type Falta = { onde: 'nome' | 'lojas'; msg: string };

export function FormularioDaConvencao({
  formulario: f,
  de,
  papelId,
  voltarPara,
  aoFechar,
  aoMudou,
  aoGravar,
}: {
  formulario: Formulario;
  /** Nula: é uma convenção nova. */
  de: ConvencaoNaTela | null;
  /** O papel com que a nova começa. */
  papelId: string | null;
  voltarPara: string;
  aoFechar: () => void;
  /** Outra pessoa mudou no meio: a tela troca, e o formulário abre de novo com o que está guardado. */
  aoMudou: (novo: SindicatoNaTela, id: string) => void;
  aoGravar: (r: ConvencaoGravada) => void;
}) {
  const base = useId();
  const catalogo = f.grupos.flatMap((g) => g.campos);
  const papeis = f.papeis.filter((p) => !p.de || p.de === de?.id);
  const umaLoja = f.lojas.length === 1;
  const [nome, setNome] = useState(() => de?.nome ?? papeis.find((p) => p.id === papelId)?.nome ?? '');
  const [papel, setPapel] = useState(() => (de ? (de.papel?.id ?? '') : (papelId ?? '')));
  const [lojas, setLojas] = useState<string[]>(() => (de?.lojas.ids.length ? de.lojas.ids : f.lojas.filter((l) => umaLoja || !l.convencao).map((l) => l.id)));
  const [itens, setItens] = useState<ItemNoFormulario[]>(() => itensAoAbrir(de?.digitados ?? [], catalogo, !!(de?.papel ?? papelId)));
  const [novo, setNovo] = useState<{ chave: string } | null>(null);
  const [falta, setFalta] = useState<Falta | null>(null);
  const [recusa, setRecusa] = useState<{ chave: string; msg: string } | null>(null);
  const [agora, setAgora] = useState<SindicatoNaTela | null>(null);
  const [saindo, setSaindo] = useState(false);
  const envio = useEnvio();

  const escolhido = papeis.find((p) => p.id === papel) ?? null;
  const corpo = { nome: nome.trim(), papelId: papel || null, lojas, itens: itensDoCorpo(itens) };
  const como = JSON.stringify(corpo);
  const comoAbriu = useRef(como).current;

  // O item que acabou de entrar, e o que o servidor recusou, recebem o cursor quando aparecem (ERR-1993).
  useEffect(() => irAoItem(novo?.chave ?? null), [novo]);
  useEffect(() => irAoItem(recusa?.chave ?? null), [recusa]);

  const pedirParaSair = () => (como === comoAbriu ? aoFechar() : setSaindo(true));
  const trocarItem = (chave: string, n: ItemNoFormulario | null) => {
    setItens((l) => l.flatMap((i) => (i.chave !== chave ? [i] : n ? [n] : [])));
    if (recusa?.chave === chave) setRecusa(null);
  };

  const enviar = () => {
    setRecusa(null);
    const semNome = !corpo.nome;
    if (semNome || !lojas.length) {
      setFalta(semNome ? { onde: 'nome', msg: 'Dê um nome à convenção. Exemplo: Convenção do Rio.' } : { onde: 'lojas', msg: 'Marque ao menos uma loja que segue esta convenção.' });
      document.getElementById(semNome ? `${base}-nome` : `${base}-loja-${f.lojas[0]?.id}`)?.focus();
      return;
    }
    setFalta(null);
    void envio.mandar(
      { ...corpo, de: de?.id, versao: de?.versao },
      (pedido) => (de ? apiPrazos.mudarConvencao(de.id, { ...corpo, versao: de.versao, pedido }) : apiPrazos.guardarConvencao({ ...corpo, pedido })),
      aoGravar,
      (e) => {
        if (e.code === 'SINDICATO_MUDOU') setAgora(doErro<{ sindicato: SindicatoNaTela }>(e).sindicato ?? null);
        const chave = e.code === 'ITEM_INVALIDO' ? campoDaRecusa(e.message, itens) : null;
        if (chave) setRecusa({ chave, msg: e.message });
        return !!chave;
      },
    );
  };

  const faltam = outrosItens(itens, escolhido, catalogo);
  return (
    <Gaveta
      titulo={de ? 'Mudar a convenção' : 'Guardar a convenção'}
      aoFechar={pedirParaSair}
      voltarPara={voltarPara}
      media
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={pedirParaSair}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={enviar}>
            {envio.enviando ? 'Um instante…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <p className="break-words">Depois de guardar, você confere campo a campo. Até lá, nada dela vale para as contas nem para os avisos.</p>

        <div className="space-y-1">
          <Label htmlFor={`${base}-nome`}>Nome da convenção</Label>
          <Input
            id={`${base}-nome`}
            data-foco-inicial
            value={nome}
            maxLength={120}
            autoComplete="off"
            aria-invalid={falta?.onde === 'nome' || undefined}
            aria-describedby={`${base}-nome-dica`}
            onChange={(e) => setNome(e.target.value)}
          />
          <p id={`${base}-nome-dica`} role={falta?.onde === 'nome' ? 'alert' : undefined} className={cn('break-words text-xs', falta?.onde === 'nome' ? 'font-semibold text-destructive' : texto2)}>
            {falta?.onde === 'nome' ? falta.msg : 'Como a loja a chama. Exemplo: Convenção do Rio.'}
          </p>
        </div>

        {papeis.length > 0 ? (
          <div className="space-y-1">
            <Label htmlFor={`${base}-papel`}>O papel, guardado em Vencimentos</Label>
            <Select id={`${base}-papel`} value={papel} onChange={(e) => setPapel(e.target.value)} aria-describedby={`${base}-papel-dica`}>
              <option value="">Sem papel, só o que eu preencher</option>
              {papeis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </Select>
            <p id={`${base}-papel-dica`} className={`break-words text-xs ${texto2}`}>
              {!escolhido
                ? 'Com o papel, o que o leitor de documentos tirou dele já vem pronto.'
                : escolhido.itens.length
                  ? 'O que veio do papel se corrige nele, em Vencimentos.'
                  : 'Este papel ainda não foi lido: nada dele veio pronto. Preencha aqui, ou leia o papel em Vencimentos.'}
            </p>
            {escolhido && (
              <a href={`/vencimentos?papel=${escolhido.id}`} target="_blank" rel="noopener noreferrer" className="inline-block min-h-6 font-semibold underline">
                Abrir o papel em Vencimentos
                <span className="sr-only"> (abre em outra aba)</span>
              </a>
            )}
          </div>
        ) : (
          <p className="break-words">
            Para guardar também o PDF, use{' '}
            <a href="/vencimentos" target="_blank" rel="noopener noreferrer" className="font-semibold underline">
              Vencimentos
              <span className="sr-only"> (abre em outra aba)</span>
            </a>{' '}
            › Guardar um papel, no tipo Convenção coletiva.
          </p>
        )}

        <fieldset className="min-w-0 space-y-2" aria-describedby={falta?.onde === 'lojas' ? `${base}-lojas-erro` : undefined}>
          <legend className="mb-1 font-bold">Lojas que a seguem</legend>
          {f.lojas.map((l) => (
            <Marca key={l.id} id={`${base}-loja-${l.id}`} marcada={lojas.includes(l.id)} aoMudar={(sim) => setLojas((x) => (sim ? [...x, l.id] : x.filter((y) => y !== l.id)))}>
              {l.nome}
              {l.convencao && l.convencao.id !== de?.id && <span className={`block font-normal ${texto2}`}>Hoje segue {l.convencao.nome}. Marcada aqui, passa para esta.</span>}
            </Marca>
          ))}
          {falta?.onde === 'lojas' && (
            <p id={`${base}-lojas-erro`} role="alert" className="text-xs font-semibold text-destructive">
              {falta.msg}
            </p>
          )}
          <p className={`break-words text-xs ${texto2}`}>Qual convenção é a de cada loja, quem diz é a contabilidade.</p>
        </fieldset>

        <section aria-labelledby={ONDE_DOS_ITENS} className="space-y-4">
          <div className="space-y-1">
            <h3 id={ONDE_DOS_ITENS} tabIndex={-1} className="font-display text-base font-bold focus:outline-none">
              O que ela diz
            </h3>
            <p className={`break-words text-xs ${texto2}`}>Copie da convenção, com o número da cláusula. Se estiver em mais de uma, escreva todas: 30ª, 33ª e 37ª.</p>
          </div>
          {f.grupos.map((g) => {
            const lidos = doGrupo(escolhido?.itens ?? [], g.campos);
            const meus = doGrupo(itens, g.campos);
            if (!lidos.length && !meus.length) return null;
            return (
              <div key={g.titulo} className="space-y-3">
                <h4 className="font-bold">{g.titulo}</h4>
                {lidos.length > 0 && <DoPapel itens={lidos} />}
                {meus.length > 0 && (
                  <ul>
                    {meus.map((i) => (
                      <Item
                        key={i.chave}
                        i={i}
                        doPapel={lidos.find((x) => x.chave === i.chave)?.valor ?? null}
                        recusa={recusa?.chave === i.chave ? recusa.msg : null}
                        aoMudar={(n) => trocarItem(i.chave, n)}
                        aoTirar={() => {
                          trocarItem(i.chave, null);
                          document.getElementById(ONDE_DOS_ITENS)?.focus();
                        }}
                      />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          {faltam.length > 0 && (
            <Acrescentar
              faltam={faltam}
              rotulo="Pôr outro item da convenção"
              aoEscolher={(chave) => {
                const i = itemNovo(chave, catalogo);
                if (!i) return;
                setItens((l) => [...l, i]);
                setNovo({ chave });
              }}
            />
          )}
        </section>

        {envio.erro && (
          <Faixa tom="crit" aoVivo>
            <p>{envio.erro}</p>
            {agora && de && (
              <Button type="button" variant="outline" size="sm" className="mt-2 h-auto min-h-10 whitespace-normal" onClick={() => aoMudou(agora, de.id)}>
                Abrir como está agora
              </Button>
            )}
          </Faixa>
        )}
      </div>

      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem guardar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar preenchendo
              </Button>
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem guardar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou aqui ainda não foi guardado. Se sair agora, isso se perde.</p>
        </Dialogo>
      )}
    </Gaveta>
  );
}
