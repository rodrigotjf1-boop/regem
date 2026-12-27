'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Selo, texto2 } from '@/components/ui/lista';
import type { DataDoPapel, ParaConferir } from '@/lib/api-leitor';
import { camposQueFaltam, emQuanto, semResposta } from '@/lib/ficha-do-papel';
import { cn } from '@/lib/utils';
import { dataCheia, diasEntre } from '../partes';
import { Faixa } from '../pecas';
import { CampoDaFicha } from './campo-da-ficha';
import { OPapel, mesmaMarca, ondeConferir, type Marcado, type PapelNaTela } from './o-papel';
import type { Conferencia } from './usar-conferencia';

// LEITOR DE DOCUMENTOS — a conferência (protótipo `mockups/regem-leitor-de-documentos.html`, "Ler um papel"): o papel de um lado e os
// campos do outro, as datas que saem daqui com a conta à mostra, o que conferir e o que acontece ao guardar. No estreito, um embaixo do
// outro. Nada aqui grava: o "Guardar" é da gaveta.

/** As datas do papel, com a conta e quanto falta; o último dia seguro entra no lugar dele. */
export function ListaDeDatas({ datas, seguro, folgaDias, hoje }: { datas: DataDoPapel[]; seguro: string | null; folgaDias: number; hoje: string }) {
  if (!datas.length) return <p className={`text-sm ${texto2}`}>Nenhuma data sai deste papel. Ele fica guardado, sem aviso.</p>;
  const linhas = [
    ...datas.map((d) => ({ chave: d.chave, nome: d.nome, dia: d.dia, conta: d.conta })),
    ...(seguro ? [{ chave: 'seguro', nome: 'Último dia seguro', dia: seguro, conta: `A folga para dar tempo de resolver: ${folgaDias === 1 ? '1 dia' : `${folgaDias} dias`} antes` }] : []),
  ].sort((a, b) => a.dia.localeCompare(b.dia));
  return (
    <ul className="divide-y divide-border">
      {linhas.map((l) => {
        const falta = diasEntre(hoje, l.dia);
        return (
          <li key={l.chave} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0">
            <span className="min-w-0 flex-1 basis-52">
              <span className="block break-words font-semibold">{l.nome}</span>
              <span className={`block break-words text-sm ${texto2}`}>{l.conta}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <b className="font-mono">{dataCheia(l.dia)}</b>
              <Selo tom={falta < 0 ? 'critico' : l.chave === 'seguro' ? 'aviso' : 'neutro'}>{emQuanto(falta)}</Selo>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** "Para conferir": cada ponto com o que olhar. `children` = o que vai embaixo de cada um ("Já conferi", na gaveta do papel). */
export function Pontos({ linhas, children }: { linhas: Pick<ParaConferir, 'chave' | 'titulo' | 'texto' | 'advogado'>[]; children?: (i: number) => React.ReactNode }) {
  return (
    <ul className="space-y-3">
      {linhas.map((l, i) => (
        <li key={l.chave} className="space-y-1 break-words text-sm">
          <b className="block">{l.titulo}</b>
          <span className="block">{l.texto}</span>
          {l.advogado && <Selo tom="neutro">Para o advogado</Selo>}
          {children?.(i)}
        </li>
      ))}
    </ul>
  );
}

/** Pôr um campo que a leitura não trouxe. A ficha da convenção usa a mesma peça. */
export function Acrescentar({ faltam, rotulo = 'Pôr outro campo do papel', aoEscolher }: { faltam: ReturnType<typeof camposQueFaltam>; rotulo?: string; aoEscolher: (chave: string) => void }) {
  const id = useId();
  const [chave, setChave] = useState('');
  const grupos = [...new Set(faltam.map((f) => f.grupo))];
  const opcao = (f: (typeof faltam)[number]) => (
    <option key={f.chave} value={f.chave}>
      {f.rotulo}
    </option>
  );
  return (
    <div className="space-y-1 pt-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="flex flex-wrap gap-2">
        <Select id={id} className="min-w-0 flex-1 basis-48" value={chave} onChange={(e) => setChave(e.target.value)}>
          <option value="">Escolha o campo</option>
          {grupos.map((g) =>
            g ? (
              <optgroup key={g} label={g}>
                {faltam.filter((f) => f.grupo === g).map(opcao)}
              </optgroup>
            ) : (
              faltam.filter((f) => !f.grupo).map(opcao)
            ),
          )}
        </Select>
        <Button
          type="button"
          variant="outline"
          disabled={!chave}
          onClick={() => {
            aoEscolher(chave);
            setChave('');
          }}
        >
          Pôr o campo
        </Button>
      </div>
    </div>
  );
}

export function ConferirOPapel({
  c,
  papel,
  hoje,
  folga,
  aoTirarDeNovo,
  children,
}: {
  c: Conferencia;
  /** `null` = a pessoa preenche com o papel na mão, sem arquivo nenhum. */
  papel: PapelNaTela | null;
  /** O "hoje" da loja do papel. */
  hoje: string;
  /** Dá para mudar quantos dias antes do vencimento o aviso conta? */
  folga: boolean;
  /** Tirar de novo só a página que não deu para ler. */
  aoTirarDeNovo: ((pagina: number) => void) | null;
  /** O que mais a pessoa pode dizer do papel (nome, quem cuida). */
  children?: React.ReactNode;
}) {
  const base = useId();
  const [marcado, setMarcado] = useState<Marcado>(null);
  /** Para onde o foco vai depois de abrir, fechar ou voltar a um campo. */
  const [foco, setFoco] = useState<{ chave: string; em: string } | null>(null);
  useEffect(() => {
    if (!foco) return;
    const linha = document.getElementById(`campo-${foco.chave}`);
    (linha?.querySelector<HTMLElement>(foco.em) ?? linha?.querySelector<HTMLElement>('button'))?.focus();
    linha?.scrollIntoView({ block: 'nearest' });
    setFoco(null);
  }, [foco]);

  const { itens, leitura, conta, recusa } = c;
  const { base: lido } = c.inicio;
  const lida = lido.campos.length + lido.perguntas.length > 0;
  const contando = conta === 'contando';
  const abertas = itens.filter(semResposta);
  const paginas = [...new Set(abertas.map((i) => i.pergunta?.pagina ?? null))];
  const faltam = camposQueFaltam(itens, c.inicio.catalogo);
  const conferir = leitura?.conferir ?? [];

  return (
    <div className="space-y-6">
      {abertas.length > 0 && (
        <Faixa tom="aviso" titulo={paginas.length === 1 && paginas[0] ? `Não consegui ler tudo na página ${paginas[0]}` : 'Não consegui ler tudo'}>
          Faltou: {abertas.map((i) => i.rotulo).join(', ')}. Não vou adivinhar: preencha com o que está no papel{aoTirarDeNovo && paginas.some(Boolean) ? ' ou tire a foto de novo' : ''}.
        </Faixa>
      )}

      <div className={cn('grid grid-cols-1 gap-6', papel && 'lg:grid-cols-2')}>
        {papel && (
          <section aria-labelledby={`${base}-papel`} className="min-w-0 space-y-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-12rem)] lg:self-start lg:overflow-y-auto lg:pr-2">
            <h3 id={`${base}-papel`} className="font-display text-base font-bold">
              O papel
            </h3>
            <OPapel
              ficha={c.inicio.base}
              papel={papel}
              marcado={marcado}
              aoVoltar={() => {
                const chave = marcado && 'campo' in marcado ? marcado.campo : itens.find((i) => i.pergunta?.pagina === (marcado && 'pagina' in marcado ? marcado.pagina : null))?.chave;
                if (chave) setFoco({ chave, em: '[data-ver]' });
              }}
            />
          </section>
        )}
        <section aria-labelledby={`${base}-campos`} className="min-w-0 space-y-2">
          <h3 id={`${base}-campos`} className="font-display text-base font-bold">
            {lida ? 'O que eu li' : 'O que está escrito no papel'}
          </h3>
          <ul>
            {itens.map((item) => {
              const ver = papel && ondeConferir(item, papel, setMarcado);
              const { pergunta } = item;
              return (
                <CampoDaFicha
                  key={item.chave}
                  item={item}
                  // O campo que o servidor recusou abre de novo, com o motivo.
                  aberto={c.abertos.includes(item.chave) || recusa?.chave === item.chave}
                  recusa={recusa?.chave === item.chave ? recusa.mensagem : null}
                  ver={ver}
                  marcado={mesmaMarca(marcado, ver?.marca ?? null)}
                  aoTirarDeNovo={aoTirarDeNovo && pergunta?.motivo === 'nao_deu' && pergunta.pagina ? () => aoTirarDeNovo(pergunta.pagina!) : null}
                  aoMudar={(textos) => c.mudar(item.chave, textos)}
                  aoEscolher={(textos) => {
                    c.escolher(item.chave, textos);
                    setFoco({ chave: item.chave, em: '[data-mudar]' });
                  }}
                  aoTirar={() => {
                    c.tirar(item.chave);
                    setFoco({ chave: item.chave, em: 'button' });
                  }}
                  aoDesfazer={() => {
                    c.desfazer(item.chave);
                    setFoco({ chave: item.chave, em: '[data-mudar], input, select, textarea' });
                  }}
                  aoAbrir={() => {
                    c.abrirCampo(item.chave);
                    setFoco({ chave: item.chave, em: 'input, select, textarea' });
                  }}
                  aoFechar={() => {
                    c.fecharCampo(item.chave);
                    setFoco({ chave: item.chave, em: '[data-mudar]' });
                  }}
                />
              );
            })}
          </ul>
          {faltam.length > 0 && (
            <Acrescentar
              faltam={faltam}
              aoEscolher={(chave) => {
                c.abrirCampo(chave);
                setFoco({ chave, em: 'input, select, textarea' });
              }}
            />
          )}
        </section>
      </div>

      {conta === 'sem_resposta' && (
        <Faixa tom="aviso" titulo="Não deu para refazer a conta agora">
          <span className="block">{recusa?.mensagem}</span>
          <button type="button" onClick={c.tentarDeNovo} className="min-h-11 rounded-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Tentar de novo
          </button>
        </Faixa>
      )}
      {conta === 'recusada' && recusa && !recusa.chave && <Faixa tom="aviso" titulo={recusa.mensagem} />}

      <div className={cn('grid grid-cols-1 gap-6 lg:grid-cols-2', conta !== 'pronta' && 'opacity-60')} aria-busy={contando}>
        <section aria-labelledby={`${base}-datas`} className="min-w-0 space-y-3">
          <h3 id={`${base}-datas`} className="font-display text-base font-bold">
            As datas que saem daqui
          </h3>
          <p className="sr-only" role="status">
            {contando ? 'Refazendo a conta.' : ''}
          </p>
          {leitura && (lida || c.ficha.campos.length > 0) ? (
            <ListaDeDatas datas={leitura.datas} seguro={leitura.ultimoDiaSeguro} folgaDias={leitura.folgaDias} hoje={hoje} />
          ) : (
            <p className={`text-sm ${texto2}`}>Preencha os campos: a conta é minha.</p>
          )}
          {folga && (leitura?.ultimoDiaSeguro || c.folga) && (
            <div className="max-w-60 space-y-1">
              <Label htmlFor={`${base}-folga`}>Quantos dias antes é seguro</Label>
              <Input
                id={`${base}-folga`}
                inputMode="numeric"
                maxLength={3}
                autoComplete="off"
                placeholder={leitura ? String(leitura.folgaDias) : undefined}
                value={c.folga}
                onChange={(e) => c.mudarFolga(e.target.value)}
              />
            </div>
          )}
        </section>
        <div className="min-w-0 space-y-6">
          {conferir.length > 0 && (
            <section aria-labelledby={`${base}-conferir`} className="space-y-3">
              <h3 id={`${base}-conferir`} className="font-display text-base font-bold">
                Para conferir
              </h3>
              <Pontos linhas={conferir} />
            </section>
          )}
          {!!leitura?.aoGuardar.length && (
            <section aria-labelledby={`${base}-guardar`} className="space-y-2">
              <h3 id={`${base}-guardar`} className="font-display text-base font-bold">
                Ao guardar
              </h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {leitura.aoGuardar.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {children}
    </div>
  );
}
