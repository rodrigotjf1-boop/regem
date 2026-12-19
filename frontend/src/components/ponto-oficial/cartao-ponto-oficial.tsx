'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { caraDoCartao, desdeCurto, juntarNomes, quandoFoi, seloDoEstado, type SituacaoDoPonto } from '@/lib/ponto-oficial';

// O CARTÃO "PONTO OFICIAL" no alto de Pessoas › Gerenciamento de ponto (PS-1; protótipo `mockups/regem-ponto-secullum.html`,
// aba "Ligar a Secullum"). As caras: não ligado (e desligado), a ligação pela metade, ligado e precisa religar. Só o
// presidente liga, religa e desliga (PS-2) — o servidor confere; aqui só não aparece o botão ao gerente. A senha, o erro
// técnico e o limite de leitura nunca aparecem (PS-10): a loja vê "Ligado" ou "Precisa religar" e a frase do que fazer.

function Logo() {
  return (
    <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-foreground font-display text-sm font-bold text-background">
      Se
    </span>
  );
}

function Linhas({ pares }: { pares: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
      {pares.map(([rotulo, valor]) => (
        <div key={rotulo} className="contents">
          <dt className={`font-bold ${texto2}`}>{rotulo}</dt>
          <dd className="min-w-0 break-words">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CartaoPontoOficial({
  situacao,
  hoje,
  ehPresidente,
  aoLigar,
  aoContinuar,
  aoReligar,
  aoDesligar,
}: {
  situacao: SituacaoDoPonto;
  /** O dia da loja (AAAA-MM-DD), para "Hoje às 10:42". */
  hoje: string;
  ehPresidente: boolean;
  aoLigar: () => void;
  aoContinuar: () => void;
  aoReligar: () => void;
  aoDesligar: () => void;
}) {
  const cara = caraDoCartao(situacao.estado);
  const selo = seloDoEstado(situacao.estado);
  const lojas = juntarNomes(situacao.lojas.map((l) => l.nome));
  const ultima = situacao.ultimaLeitura.em ? quandoFoi(situacao.ultimaLeitura.em, hoje) : null;
  const desde = desdeCurto(situacao.ultimaLeitura.em, hoje);
  const ateQuando = desde ? (/^\d/.test(desde) ? `as ${desde}` : desde) : null;
  const semLojaNaTela = (cara === 'ligado' || cara === 'religar') && situacao.lojas.length === 0;
  const sub =
    cara === 'ligado' || cara === 'religar'
      ? semLojaNaTela
        ? 'O ponto oficial não está ligado nesta loja'
        : 'O ponto destas lojas é o da Secullum'
      : 'O ponto que a pessoa bate no relógio ou no tablet ligado à Secullum';

  return (
    <Card role="region" className="space-y-3 p-4" aria-labelledby="ponto-oficial-titulo">
      <div className="flex flex-wrap items-start gap-3">
        <Logo />
        <div className="min-w-0 flex-1">
          <h2 id="ponto-oficial-titulo" className="font-display text-base font-bold">
            Ponto oficial · Secullum
          </h2>
          <p className={`text-sm ${texto2}`}>{sub}</p>
        </div>
        <Selo tom={selo.tom}>{selo.texto}</Selo>
      </div>

      {cara === 'nao_ligado' && (
        <>
          {situacao.estado === 'desligado' && <p className="text-sm">{situacao.frase}</p>}
          <p className="text-sm">
            Ligado, o Regem lê as batidas da Secullum e mostra aqui quem bateu, os atrasos, as faltas e as horas extras. O Mister
            conta pelo WhatsApp.
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            <li>Precisa do plano Pro ou acima da Secullum, com a integração ligada.</li>
            <li>Precisa de um usuário da Secullum só para o Regem.</li>
            <li>O CPF de cada pessoa no cadastro do Regem é o que casa com a Secullum.</li>
          </ul>
          {ehPresidente ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={aoLigar}>
                Ligar a Secullum
              </Button>
            </div>
          ) : (
            <p className={`text-sm ${texto2}`}>Só o presidente liga a Secullum. Peça a quem é presidente no Regem.</p>
          )}
        </>
      )}

      {cara === 'configurando' && (
        <>
          <p className="text-sm">{situacao.frase}</p>
          {ehPresidente ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={aoContinuar}>
                Continuar a ligação
              </Button>
            </div>
          ) : (
            <p className={`text-sm ${texto2}`}>Só o presidente termina a ligação.</p>
          )}
        </>
      )}

      {cara === 'ligado' && (
        <>
          {semLojaNaTela ? (
            <p className="text-sm">{situacao.frase}</p>
          ) : (
            <>
              <Linhas
                pares={[
                  ['Lojas', lojas],
                  ['Atualizado', ultima ?? 'Lendo pela primeira vez'],
                  ...(ehPresidente && situacao.usuario ? ([['Usuário da Secullum', situacao.usuario]] as [string, string][]) : []),
                  ...(situacao.ligadoEm ? ([['Ligado em', `${quandoFoi(situacao.ligadoEm, hoje)}${situacao.ligadoPor ? `, por ${situacao.ligadoPor}` : ''}`]] as [string, string][]) : []),
                ]}
              />
              <p className="text-sm">Nestas lojas, o terminal de ponto do Regem não marca: a batida é a do relógio ou do tablet ligado à Secullum.</p>
            </>
          )}
          {ehPresidente ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={aoReligar}>
                Trocar o usuário
              </Button>
              <Button type="button" variant="outline" className="hover:border-destructive hover:bg-destructive/10" onClick={aoDesligar}>
                Desligar
              </Button>
            </div>
          ) : (
            <p className={`text-sm ${texto2}`}>Só o presidente muda a ligação.</p>
          )}
        </>
      )}

      {cara === 'religar' && (
        <>
          <p className="text-sm font-bold">{situacao.frase}</p>
          {!semLojaNaTela && (
            <Linhas
              pares={[
                ['Último ponto recebido', ultima ?? 'Nenhum ainda'],
                ['Lojas', lojas],
              ]}
            />
          )}
          {ehPresidente ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={aoReligar}>
                Religar
              </Button>
              <Button type="button" variant="outline" className="hover:border-destructive hover:bg-destructive/10" onClick={aoDesligar}>
                Desligar
              </Button>
            </div>
          ) : (
            <p className={`text-sm ${texto2}`}>Só o presidente religa.{ateQuando ? ` Até lá, o ponto aparece até ${ateQuando}.` : ''}</p>
          )}
        </>
      )}
    </Card>
  );
}
