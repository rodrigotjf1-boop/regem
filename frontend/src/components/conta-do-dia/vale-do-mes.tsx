'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { brl, NomeComApoio, Selo, TituloLista, Vazio, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, type LinhaDoValeDoMes, type ValeDoMesLista } from '@/lib/api-conta-do-dia';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

// PESSOAS › CONTRATAÇÃO › VALE-TRANSPORTE (mig 600; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Vaga CLT",
// "O vale do mês"). O vale de quem é CLT (12x36 ou 5x2), com a admissão pronta pelo Regem e o vale pedido: o crédito no
// cartão de transporte do mês (os dias da Escala menos as faltas do mês anterior, vezes o valor do dia), o desconto na folha
// (até o percentual do salário básico, nunca mais que o crédito) e o que a loja paga. A conta vem PRONTA do servidor (V74): a
// tela não soma nem multiplica dinheiro. O mês sai do seletor nativo; sem escolha, o servidor manda o que vem (o vale se
// credita antes). Só a leitura mais nova pinta a tela (V64); a falha guarda a lista do MESMO mês e avisa (V37). Não há busca
// nem situação que filtre: a lista é a do servidor, até 200 pessoas, e o filtro na tela esconderia quem ficou de fora (V39).

const centavos = (c: number | null) => (c === null ? '—' : brl(c / 100));
const MAXIMO_DO_DIA = 20_000;

function Linha({ l, aoInformar }: { l: LinhaDoValeDoMes; aoInformar: () => void }) {
  return (
    <li className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-card p-3">
      <div className="min-w-0 flex-1 basis-72 space-y-1.5 text-sm">
        <NomeComApoio nome={l.nome} apoio={[l.vinculo, l.loja].filter(Boolean).join(' · ')}>
          {l.faltaOValor && (
            <Selo tom="aviso" quebrar>
              Falta o valor do dia
            </Selo>
          )}
        </NomeComApoio>
        <p className="m-0 break-words">
          <b>Crédito:</b> {l.contaDoCredito}
        </p>
        <p className="m-0 break-words">
          <b>Desconto na folha:</b> {l.contaDoDesconto}
        </p>
        <p className={`m-0 break-words text-xs ${texto2}`}>
          {l.valorDiaCentavos === null ? 'Sem o valor do dia: informe o que a passagem custa, ida e volta.' : `Valor do dia: ${centavos(l.valorDiaCentavos)}, ${l.origem}.`}
        </p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {!l.faltaOValor && (
          // no celular, um valor por linha: em três colunas o "R$ 154,00" vazava a 320 px
          <dl className="m-0 grid w-full grid-cols-1 gap-x-3 gap-y-0.5 text-xs sm:w-auto sm:grid-cols-3 sm:text-right">
            {(
              [
                ['Crédito', l.creditoCentavos],
                ['Desconto', l.descontoCentavos],
                ['Loja paga', l.lojaCentavos],
              ] as const
            ).map(([rotulo, valor]) => (
              <div key={rotulo} className="flex items-baseline justify-between gap-3 sm:block">
                <dt className={texto2}>{rotulo}</dt>
                <dd className="m-0 whitespace-nowrap font-mono text-sm font-semibold">{centavos(valor)}</dd>
              </div>
            ))}
          </dl>
        )}
        <Button type="button" variant="outline" size="sm" onClick={aoInformar} aria-label={`${l.valorDiaDaLojaCentavos === null ? 'Informar' : 'Mudar'} o valor do dia de ${l.nome}`}>
          {l.valorDiaDaLojaCentavos === null ? 'Informar o valor do dia' : 'Mudar o valor do dia'}
        </Button>
      </div>
    </li>
  );
}

function DialogoDoValorDoDia({ l, aoFechar, aoGravado }: { l: LinhaDoValeDoMes; aoFechar: () => void; aoGravado: () => void }) {
  const [valor, setValor] = useState(l.valorDiaDaLojaCentavos === null ? '' : (l.valorDiaDaLojaCentavos / 100).toFixed(2));
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const centavosDigitados = valor === '' ? NaN : Math.round(Number(valor) * 100);
  const valido = centavosDigitados >= 1 && centavosDigitados <= MAXIMO_DO_DIA;

  async function gravar(valorDiaCentavos: number | null) {
    setGravando(true);
    setErro('');
    try {
      const r = await apiContaDoDia.informarValorDoDia(l.admissaoId, valorDiaCentavos);
      toast.success(
        r.valorDiaCentavos === null
          ? `O vale de ${l.nome} volta a sair pelo que a pessoa disse na ficha.`
          : `Valor do dia de ${l.nome}: ${centavos(r.valorDiaCentavos)}. A conta do mês já usa este.`,
      );
      aoGravado();
      return;
    } catch (e) {
      const frase = e instanceof Error && e.message ? e.message : 'Não deu para gravar o valor do dia. Tente de novo.';
      // A admissão que saiu, foi encerrada ou deixou de pedir o vale: a lista se lê de novo, com o porquê.
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        toast.error(frase);
        aoGravado();
        return;
      }
      setErro(frase);
    }
    setGravando(false);
  }

  return (
    <Dialogo
      titulo="Valor do dia do vale-transporte"
      fecharNoFundo={false}
      aoFechar={() => !gravando && aoFechar()}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={gravando} onClick={aoFechar}>
            Voltar
          </Button>
          {l.valorDiaDaLojaCentavos !== null && (
            <Button type="button" variant="outline" disabled={gravando} onClick={() => void gravar(null)}>
              Usar o da ficha
            </Button>
          )}
          <Button
            type="button"
            disabled={!valido || gravando}
            onClick={() => {
              if (!valido) {
                setErro('Informe o valor do dia, de R$ 0,01 a R$ 200,00.');
                return;
              }
              void gravar(centavosDigitados);
            }}
          >
            {gravando ? 'Gravando…' : 'Gravar o valor'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {erro && <Faixa tom="critico" titulo={erro} alerta />}
        <p className="m-0 break-words">
          {l.nome} · {l.vinculo}
          {l.loja ? ` · ${l.loja}` : ''}
        </p>
        <div className="space-y-1">
          <Label htmlFor="vale-do-mes-valor">Quanto custa o dia (ida e volta)</Label>
          <InputMoeda
            id="vale-do-mes-valor"
            value={valor}
            onChange={(v) => {
              setValor(v);
              setErro('');
            }}
            disabled={gravando}
            placeholder="0,00"
            className="w-44 max-w-full"
            descritoPor="vale-do-mes-ajuda"
          />
        </div>
        <p id="vale-do-mes-ajuda" className={`m-0 break-words text-xs ${texto2}`}>
          O que a passagem custa no caminho de casa ao trabalho, ida e volta, pelos meios que a pessoa declarou. O valor da loja vence o que a pessoa disse na
          ficha{l.valorDiaOrigem === 'ficha' && l.valorDiaCentavos !== null ? ` (hoje, ${centavos(l.valorDiaCentavos)})` : ''}. Vale para este e os próximos
          meses.
        </p>
      </div>
    </Dialogo>
  );
}

export function ValeDoMes() {
  // `null` = o mês que o servidor escolhe (o que vem); depois da primeira leitura, o mês dela.
  const [mes, setMes] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [lida, setLida] = useState<{ dados: ValeDoMesLista; pedido: string | null } | null>(null);
  const [versao, setVersao] = useState(0);
  const [aberta, setAberta] = useState<LinhaDoValeDoMes | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado('carregando');
    void ler(
      () => apiContaDoDia.valeDoMes(mes ?? undefined),
      (dados) => {
        setLida({ dados, pedido: mes });
        setEstado('ok');
      },
      (e) => {
        // A recusa (perdeu o acesso, o módulo desligou, o mês inválido) não deixa a lista antiga na tela.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setLida(null);
        setEstado('erro');
      },
    );
  }, [ler, mes]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const falhou = estado === 'erro';
  // A lista na tela é a do mês pedido; com a falha, só a do MESMO mês (nunca a de outro com o título deste).
  const dados = lida && (!falhou || lida.pedido === mes) ? lida.dados : null;
  const mesNaTela = mes ?? dados?.mes ?? '';
  const t = dados?.totais ?? null;

  return (
    <div className="space-y-4">
      <section className="space-y-3" aria-labelledby="vale-mes-titulo">
        {dados ? (
          <TituloLista
            id="vale-mes-titulo"
            titulo={dados.titulo}
            total={dados.linhas.length}
            mostrando={dados.linhas.length}
            um="pessoa com o vale"
            varios="pessoas com o vale"
          />
        ) : (
          <h2 id="vale-mes-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">
            Vale-transporte do mês
          </h2>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="vale-mes-escolha">Mês</Label>
            <input
              id="vale-mes-escolha"
              type="month"
              value={mesNaTela}
              min="2020-01"
              max="2099-12"
              onChange={(e) => e.target.value && setMes(e.target.value)}
              className="h-10 w-48 max-w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <Button type="button" variant="outline" size="sm" disabled={!dados} onClick={() => dados && setMes(dados.anterior)}>
            Mês anterior
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!dados} onClick={() => dados && setMes(dados.seguinte)}>
            Mês seguinte
          </Button>
        </div>

        {estado === 'carregando' && !dados && <SkeletonList rows={3} />}
        {falhou && (
          <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60">Não deu para ler o vale-transporte do mês.{dados ? ' A lista abaixo é a da última leitura.' : ''}</span>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </Card>
        )}

        {dados && t && dados.linhas.length > 0 && (
          <Card className={`grid grid-cols-1 gap-3 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4 ${estado === 'ok' ? '' : 'opacity-60'}`}>
            <div className="min-w-0">
              <span className={`block text-xs ${texto2}`}>Crédito nos cartões</span>
              <b className="font-mono text-lg">{centavos(t.creditoCentavos)}</b>
            </div>
            <div className="min-w-0">
              <span className={`block text-xs ${texto2}`}>Desconto nas folhas</span>
              <b className="font-mono text-lg">{centavos(t.descontoCentavos)}</b>
            </div>
            <div className="min-w-0">
              <span className={`block text-xs ${texto2}`}>A loja paga</span>
              <b className="font-mono text-lg">{centavos(t.lojaCentavos)}</b>
            </div>
            <div className="min-w-0">
              <span className={`block text-xs ${texto2}`}>Sem o valor do dia</span>
              <b className="font-mono text-lg">{t.semValor}</b>
              {t.semValor > 0 && <span className={`block text-xs ${texto2}`}>fora das somas até a loja informar</span>}
            </div>
          </Card>
        )}

        {dados && dados.linhas.length > 0 && (
          <>
            <ul className={`m-0 list-none space-y-2 p-0 ${estado === 'ok' ? '' : 'opacity-60'}`} aria-busy={estado === 'carregando'}>
              {dados.linhas.map((l) => (
                <Linha key={`vale-mes-${l.admissaoId}`} l={l} aoInformar={() => setAberta(l)} />
              ))}
            </ul>
            {dados.cortada && <p className={`m-0 text-xs ${texto2}`}>Mostrando as {dados.linhas.length} primeiras pessoas, em ordem de nome.</p>}
          </>
        )}
        {dados && estado === 'ok' && dados.linhas.length === 0 && (
          <Vazio>
            <span>
              <b className="block text-foreground">Ninguém com o vale-transporte neste mês</b>
              Aparece aqui quem é CLT (12x36 ou 5x2), com a admissão pronta pelo Regem e o vale pedido na admissão. O intermitente tem o vale de cada turno, nas Contas
              do dia.
            </span>
          </Vazio>
        )}
        {dados && <p className={`m-0 break-words text-xs ${texto2}`}>{dados.nota}</p>}
      </section>

      {aberta && (
        <DialogoDoValorDoDia
          key={`valor-do-dia-${aberta.admissaoId}`}
          l={aberta}
          aoFechar={() => setAberta(null)}
          aoGravado={() => {
            setAberta(null);
            setVersao((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}
