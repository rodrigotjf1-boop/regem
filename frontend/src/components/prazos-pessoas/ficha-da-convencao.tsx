'use client';

import { FileText, Pencil } from 'lucide-react';
import type { ConvencaoNaTela, ItemNaTela, PisoNaTela, SindicatoNaTela } from '@/lib/prazos-pessoas';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, texto2 } from '@/components/ui/lista';
import { abrirArquivo } from '@/components/vencimentos/pecas';
import { Faixa, LinkDoRegem, ListaDeDatas, OQueAconteceu, Quadro, SeloDoPrazo } from './pecas';

// A FICHA DE UMA CONVENÇÃO (DP-9): se já foi conferida, o que ela diz com a cláusula, as datas, o salário de cada função contra o piso e o que
// mais ela manda na rotina. Tudo pronto do servidor. Quem não é o presidente recebe só o que manda na rotina: piso, salário e valor em reais
// nem vêm na resposta, e os botões não aparecem.

export type OQueFazer = 'conferir' | 'mudar' | 'apagar' | 'recado' | 'confirmou';

/** Onde o cursor cai quando o botão que a pessoa tocou some da tela. */
export const idDaConvencao = (id: string) => `convencao-${id}`;
export const idDoConferir = (id: string) => `convencao-conferir-${id}`;
export const pedeConferencia = (c: ConvencaoNaTela): boolean => !c.conferida && c.paraConferir.length > 0;

function OQueDiz({ itens }: { itens: readonly ItemNaTela[] }) {
  return (
    <Pares>
      {itens.map((i) => (
        <Par key={i.chave} rotulo={i.nome}>
          <span className="block break-words">{i.valor}</span>
          {[i.nota, i.onde].filter(Boolean).map((t) => (
            <span key={t} className={`block break-words text-xs ${texto2}`}>
              {t}
            </span>
          ))}
        </Par>
      ))}
    </Pares>
  );
}

function SalarioContraOPiso({ pisos, onde, podeMudar, aoAnotar }: { pisos: readonly PisoNaTela[]; onde: SindicatoNaTela['ondeOsPisos']; podeMudar: boolean; aoAnotar: (p: PisoNaTela) => void }) {
  return (
    <div className="space-y-2">
      <h4 className="font-display text-base font-bold">Salário contra o piso</h4>
      {pisos.length === 0 ? (
        <p className={`text-sm ${texto2}`}>Ninguém da equipe trabalha nas lojas desta convenção.</p>
      ) : (
        <ListaDados<PisoNaTela>
          legenda="O salário de cada função contra o piso da convenção"
          linhas={[...pisos]}
          chave={(p) => p.chave}
          nome={(p) => [p.funcao, p.lojas].filter(Boolean).join(', ')}
          colunas={[
            { titulo: 'Função', celula: (p) => <NomeComApoio nome={p.funcao} apoio={p.lojas} /> },
            {
              titulo: 'Piso',
              classe: 'min-w-40',
              celula: (p) => (
                <>
                  {p.piso ? <span className="whitespace-nowrap font-mono">{p.piso}</span> : <span className={texto2}>Sem o piso</span>}
                  {p.nota && <span className={`block text-xs ${texto2}`}>{p.nota}</span>}
                </>
              ),
            },
            { titulo: 'Quem está nela', classe: 'min-w-40', celula: (p) => p.quem },
            {
              titulo: 'Situação',
              inteira: true,
              classe: 'min-w-48',
              celula: (p) => (
                <span className="block space-y-1">
                  <SeloDoPrazo tom={p.situacao.tom}>{p.situacao.texto}</SeloDoPrazo>
                  {[p.detalhe, ...p.notas].filter(Boolean).map((t) => (
                    <span key={t} className={`block break-words text-xs ${texto2}`}>
                      {t}
                    </span>
                  ))}
                </span>
              ),
            },
          ]}
          acoes={podeMudar && pisos.some((p) => p.proposta) ? (p) => (p.proposta ? [{ rotulo: 'Anotar o piso', icone: Pencil, aoClicar: () => aoAnotar(p), tom: 'primaria' }] : []) : undefined}
        />
      )}
      <p className={`break-words text-sm ${texto2}`}>
        O Regem não muda salário. O piso de cada função fica em <LinkDoRegem onde={onde} />.
      </p>
    </div>
  );
}

export function FichaDaConvencao({
  c,
  s,
  aoFazer,
  aoAnotarPiso,
}: {
  c: ConvencaoNaTela;
  s: SindicatoNaTela;
  aoFazer: (oQue: OQueFazer) => void;
  aoAnotarPiso: (p: PisoNaTela) => void;
}) {
  const BOTAO = 'h-auto min-h-11 whitespace-normal';
  return (
    <section aria-labelledby={idDaConvencao(c.id)} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 id={idDaConvencao(c.id)} tabIndex={-1} className="break-words font-display text-lg font-bold focus:outline-none">
            {c.nome}
          </h3>
          <p className={`break-words text-sm ${texto2}`}>{c.lojas.texto}</p>
        </div>
        {s.podeMudar && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className={BOTAO} aria-label={`Mudar: ${c.nome}`} onClick={() => aoFazer('mudar')}>
              Mudar
            </Button>
            <Button type="button" variant="outline" className={BOTAO} aria-label={`Apagar: ${c.nome}`} onClick={() => aoFazer('apagar')}>
              Apagar
            </Button>
          </div>
        )}
      </div>

      {c.faixas.map((f) => (
        <Faixa key={f.titulo} tom={f.tom} titulo={f.titulo}>
          {f.texto}
        </Faixa>
      ))}
      {s.podeMudar && pedeConferencia(c) && (
        <Button type="button" id={idDoConferir(c.id)} className={BOTAO} onClick={() => aoFazer('conferir')}>
          Conferir campo a campo
        </Button>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Quadro titulo="A ficha" nivel={4}>
          <OQueDiz itens={c.ficha} />
        </Quadro>
        <Quadro titulo="As datas que ela traz" nivel={4}>
          {c.datas.length ? <ListaDeDatas datas={c.datas} /> : <p className={`text-sm ${texto2}`}>Nenhuma ainda. Elas saem da vigência e da data-base.</p>}
        </Quadro>
      </div>

      {c.pisos && <SalarioContraOPiso pisos={c.pisos} onde={s.ondeOsPisos} podeMudar={s.podeMudar} aoAnotar={aoAnotarPiso} />}

      {c.mais.length > 0 && (
        <Quadro titulo="O que mais ela manda" nivel={4}>
          <OQueDiz itens={c.mais} />
        </Quadro>
      )}

      {s.podeMudar && (c.papel?.temArquivo || (!c.confirmada && c.lojas.ids.length > 0)) && (
        <div className="flex flex-wrap gap-2">
          {c.papel?.temArquivo && (
            <Button type="button" variant="outline" className={BOTAO} onClick={() => void abrirArquivo(c.papel!.id, c.papel!.nome)}>
              <FileText className="mr-1.5 h-4 w-4 flex-none" aria-hidden="true" />
              {c.papel.pdf ? 'Abrir o PDF' : 'Abrir o papel'}
              <span className="sr-only"> de {c.nome} (abre em outra aba)</span>
            </Button>
          )}
          {!c.confirmada && c.lojas.ids.length > 0 && (
            <>
              {s.comRecado && (
                <Button type="button" variant="outline" className={BOTAO} onClick={() => aoFazer('recado')}>
                  Confirmar com a contabilidade
                </Button>
              )}
              <Button type="button" variant="outline" className={BOTAO} onClick={() => aoFazer('confirmou')}>
                A contabilidade confirmou
              </Button>
            </>
          )}
        </div>
      )}

      <OQueAconteceu historico={c.historico} />
    </section>
  );
}
