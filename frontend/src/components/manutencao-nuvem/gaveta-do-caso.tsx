'use client';

import { useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Alto, Carregando, DE_NOVO_MS, DialogoDaFoto, LinhasDaFicha, useFocoNoTopo, type DaGaveta } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { TOM_NA_TELA } from '@/lib/manutencao';
import { QUADRO_DO_PASSO, type Faz, type OQueFazer, type PassoComQuadro, type QualTexto, type TelaDoCaso } from '@/lib/manutencao-nuvem';
import { DialogoDaComida, DialogoDesfazerPasso, DialogoDoConsertoDoCaso, DialogoDosDados, DialogoDoPasso, DialogoDoTexto } from './dialogos-do-caso';
import { useDaNuvem, type AoAbrir } from './pecas';

// A GAVETA DE UM CASO DE LUZ (protótipo `mockups/regem-manutencao-preventiva.html`, a aba da luz; MT-8 a MT-11): em que pé está, o que fazer agora, os
// prazos da distribuidora, o que ela não pode exigir, o que foi juntado e a comida perdida, à parte. Cada data vem do servidor, com o artigo.

type Quadros =
  | { que: 'texto'; d: TelaDoCaso; qual: QualTexto }
  | { que: 'passo'; d: TelaDoCaso; tipo: PassoComQuadro }
  | { que: 'conserto' | 'comida' | 'dados'; d: TelaDoCaso }
  | { que: 'desfazer'; d: TelaDoCaso; passoId: string; oQue: string; foto: boolean }
  | { que: 'foto'; nome: string; endereco: string };

/** O que cada botão de "O que fazer agora" abre. */
function doBotao(d: TelaDoCaso, faz: Faz): Quadros | null {
  switch (faz.que) {
    case 'texto':
      return { que: 'texto', d, qual: faz.qual };
    case 'vieram':
      return { que: 'passo', d, tipo: 'vistoria' };
    case 'passo':
      return faz.tipo in QUADRO_DO_PASSO ? { que: 'passo', d, tipo: faz.tipo as PassoComQuadro } : null;
    default:
      return { que: faz.que, d };
  }
}

export function GavetaDoCaso({ id, nome, vez, voltarPara, aoMudar, aoFechar, aoAbrir }: DaGaveta & { aoAbrir: AoAbrir }) {
  const { l, carregar } = useDaNuvem(() => api.caso(id), vez, 'Não consegui abrir o caso agora.', DE_NOVO_MS);
  const [quadro, setQuadro] = useState<Quadros | null>(null);
  const d = l.tipo === 'ok' && Array.isArray(l.v?.fazer) ? l.v : null;
  useFocoNoTopo(d);
  return (
    <>
      <Gaveta
        titulo={`Queimou com a luz: ${d?.aparelho.nome ?? nome}`}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {d && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: 'aparelho', id: d.aparelho.id, nome: d.aparelho.nome })}>
                Abrir a ficha
              </Button>
            )}
            {d?.pode.decidir && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setQuadro({ que: 'passo', d, tipo: 'fim' })}>
                Encerrar o caso
              </Button>
            )}
          </>
        }
      >
        {l.tipo === 'lendo' && <Carregando texto="Abrindo o caso…" />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {d && (
          <div className="space-y-4" data-momento={d.momento}>
            <Alto>{[d.loja, d.situacao, d.abriu].filter(Boolean).join(' · ')}</Alto>
            {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
            <Conteudo d={d} abrir={setQuadro} />
          </div>
        )}
      </Gaveta>
      <QuadrosDoCaso quadro={quadro} abrir={setQuadro} aoMudar={aoMudar} />
    </>
  );
}

function Conteudo({ d, abrir }: { d: TelaDoCaso; abrir: (q: Quadros | null) => void }) {
  const naLista = new Set(d.fazer.map((f) => (f.botao?.faz.que === 'texto' ? f.botao.faz.qual : '')));
  // Os textos que não estão entre os botões do momento continuam à mão: é a cópia do que foi mandado.
  const outrosTextos = d.textos.filter((t) => !naLista.has(t.chave));
  const { desfazer } = d.pode;
  return (
    <>
      <Faixa tom={TOM_NA_TELA[d.topo.tom]} titulo={d.topo.titulo}>
        {d.topo.texto}
      </Faixa>
      {d.fazer.length > 0 && (
        <Secao titulo="O que fazer agora">
          <ul className="divide-y divide-border">
            {d.fazer.map((f) => (
              <Fazer key={f.chave} f={f} aoTocar={(faz) => abrir(doBotao(d, faz))} />
            ))}
          </ul>
        </Secao>
      )}
      {d.prazos.length > 0 && (
        <Secao titulo="Os prazos deles">
          {d.datasDeHoje && <p className="break-words text-sm font-semibold">{d.datasDeHoje}</p>}
          <ul className="divide-y divide-border">
            {d.prazos.map((p) => (
              <li key={p.chave} data-prazo={p.chave} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="min-w-0 flex-1 basis-60">
                  <b className="block break-words">{p.titulo}</b>
                  <span className={`block break-words ${texto2}`}>{p.texto}</span>
                </span>
                <Selo tom={TOM_NA_TELA[p.tom]}>{p.selo}</Selo>
              </li>
            ))}
          </ul>
          <p className={`break-words text-xs ${texto2}`}>
            {d.norma.texto}{' '}
            <a href={d.norma.fonte} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">
              Ler a norma
            </a>
          </p>
        </Secao>
      )}
      {d.naoPodem.length > 0 && (
        <Secao titulo="O que não podem exigir">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {d.naoPodem.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
          <p className={`break-words text-xs ${texto2}`}>Arts. 602, 614 e 618 da mesma norma.</p>
        </Secao>
      )}
      <Secao titulo="O que juntei">
        <LinhasDaFicha linhas={d.juntei} />
        {d.fotos.length > 0 && <Fotos d={d} abrir={abrir} />}
        <div className="flex flex-wrap gap-2">
          {d.pode.anotar && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'passo', d, tipo: 'foto' })}>
              Guardar uma foto
            </Button>
          )}
          {d.pode.mudar && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'dados', d })}>
              Corrigir os dados
            </Button>
          )}
          {outrosTextos.map((t) => (
            <Button key={t.chave} type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'texto', d, qual: t.chave })}>
              Ver o texto: {t.titulo}
            </Button>
          ))}
        </div>
      </Secao>
      {(d.dados.guardaComida || d.comida.escolhidas > 0) && <Comida d={d} abrir={abrir} />}
      {d.historia.length > 0 && (
        <Secao titulo="O que aconteceu">
          <ol className="space-y-2 text-sm">
            {d.historia.map((h) => (
              <li key={h.id} className="border-l-2 border-border pl-3">
                <b className="block break-words">{h.titulo}</b>
                <span className={`block break-words ${texto2}`}>
                  {h.quando}. {h.texto}
                </span>
              </li>
            ))}
          </ol>
          {desfazer && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'desfazer', d, passoId: desfazer.passoId, oQue: desfazer.titulo, foto: false })}>
              Desfazer o último passo
            </Button>
          )}
        </Secao>
      )}
    </>
  );
}

function Fazer({ f, aoTocar }: { f: OQueFazer; aoTocar: (faz: Faz) => void }) {
  const { botao } = f;
  return (
    <li data-fazer={f.chave} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
      <span className="min-w-0 flex-1 basis-60">
        <b className="block break-words">{f.titulo}</b>
        <span className={`block break-words ${texto2}`}>{f.texto}</span>
      </span>
      {botao && (
        <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal" variant={botao.principal ? 'default' : 'outline'} aria-label={`${botao.rotulo}: ${f.titulo}`} onClick={() => aoTocar(botao.faz)}>
          {botao.rotulo}
        </Button>
      )}
    </li>
  );
}

function Fotos({ d, abrir }: { d: TelaDoCaso; abrir: (q: Quadros) => void }) {
  return (
    <ul className="divide-y divide-border" aria-label="As fotos do caso">
      {d.fotos.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
          <span className="min-w-0 flex-1 basis-40">
            <b className="block break-words">{f.nome}</b>
            <span className={`block break-words text-xs ${texto2}`}>{f.quando}</span>
          </span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" aria-label={`Ver a foto: ${f.nome}, ${f.quando}`} onClick={() => abrir({ que: 'foto', nome: f.nome, endereco: f.ref })}>
              Ver
            </Button>
            {f.tira && (
              <Button type="button" size="sm" variant="outline" aria-label={`Tirar a foto: ${f.nome}, ${f.quando}`} onClick={() => abrir({ que: 'desfazer', d, passoId: f.id, oQue: f.nome, foto: true })}>
                Tirar
              </Button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Comida({ d, abrir }: { d: TelaDoCaso; abrir: (q: Quadros) => void }) {
  const { comida } = d;
  const escolhidas = comida.linhas.filter((x) => x.escolhida);
  return (
    <Secao titulo="A comida perdida">
      {escolhidas.length > 0 ? (
        <ul className="divide-y divide-border">
          {escolhidas.map((x) => (
            <li key={x.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-40">
                <b className="block break-words">{x.nome}</b>
                <span className={`block break-words ${texto2}`}>{[x.quanto, x.quando, x.foto ? 'Com foto' : 'Sem foto'].filter(Boolean).join(' · ')}</span>
              </span>
              {x.valor && <b className="whitespace-nowrap font-mono">{x.valor}</b>}
              {x.valor === null && <span className={texto2}>Sem o custo</span>}
            </li>
          ))}
          {comida.total && (
            <li className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-sm">
              <b className="min-w-0 flex-1 basis-40">Total</b>
              <b className="whitespace-nowrap font-mono">{comida.total}</b>
            </li>
          )}
        </ul>
      ) : (
        <p className="break-words text-sm">{comida.linhas.length ? 'Nada escolhido ainda. Marque no Desperdício o que se perdeu na queda.' : comida.vazio}</p>
      )}
      {comida.semValor && <p className={`break-words text-sm ${texto2}`}>{comida.semValor}</p>}
      {d.pode.mudar && comida.linhas.length > 0 && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'comida', d })}>
          {escolhidas.length ? 'Mudar a escolha' : 'Escolher no Desperdício'}
        </Button>
      )}
      <p className={`break-words text-xs ${texto2}`}>{comida.dica}</p>
    </Secao>
  );
}

function QuadrosDoCaso({ quadro, abrir, aoMudar }: { quadro: Quadros | null; abrir: (q: Quadros | null) => void; aoMudar: () => void }) {
  if (!quadro) return null;
  const aoFechar = () => abrir(null);
  if (quadro.que === 'foto') return <DialogoDaFoto titulo={quadro.nome} endereco={quadro.endereco} aoFechar={aoFechar} />;
  const comum = { d: quadro.d, aoMudar, aoFechar };
  switch (quadro.que) {
    case 'texto':
      return <DialogoDoTexto {...comum} qual={quadro.qual} aoAnotar={(tipo) => abrir({ que: 'passo', d: quadro.d, tipo })} />;
    case 'passo':
      return <DialogoDoPasso key={quadro.tipo} {...comum} tipo={quadro.tipo} />;
    case 'desfazer':
      return <DialogoDesfazerPasso {...comum} passoId={quadro.passoId} oQue={quadro.oQue} foto={quadro.foto} />;
    case 'conserto':
      return <DialogoDoConsertoDoCaso {...comum} />;
    case 'comida':
      return <DialogoDaComida {...comum} />;
    default:
      return <DialogoDosDados {...comum} />;
  }
}
