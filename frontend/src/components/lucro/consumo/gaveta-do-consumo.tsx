'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { handleApiError } from '@/lib/api';
import { apiConsumo } from '@/lib/api-lucro';
import { emReais } from '@/lib/conciliacao';
import {
  centavosDoCampo, linhaDoHorario, linhasDaConta, linhasDoPorQue, oQueDaParaFazer, reaisNoCampo, topoDaConta, vendaNoPeriodo,
  type ContaNaTela, type LinhaDaConta, type TelaDoConsumo,
} from '@/lib/contas-de-consumo';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ListaDados, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { LINK_DE_BOTAO, Valor } from '../pecas';

// POR QUE A CONTA MUDOU (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-11): as partes da diferença, que somam sempre o total; a
// conta de agora ao lado da de antes; a iluminação da rua, que a pessoa copia da conta; e a simulação da tarifa branca. O gerente vê o consumo,
// e nenhum valor em reais: o servidor nem manda.

const O_NOME = { luz: 'Conta de luz', agua: 'Conta de água', gas: 'Conta de gás' } as const;

export function GavetaDoConsumo({ c, horarios, presidente, voltarPara, relogio, aoVerORelogio, aoFechar, aoReler }: {
  c: ContaNaTela;
  horarios: TelaDoConsumo['horariosDaBranca'];
  presidente: boolean;
  voltarPara: string;
  /** Na água: em que pé está o relógio, numa frase. */
  relogio: string | null;
  aoVerORelogio: () => void;
  aoFechar: () => void;
  aoReler: () => void;
}) {
  const topo = topoDaConta(c);
  const porQue = linhasDoPorQue(c);
  const fazer = oQueDaParaFazer(c);
  return (
    <Gaveta
      titulo={O_NOME[c.tipo]}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Fechar
          </Button>
          {c.papelId && (
            <Link href={`/vencimentos?papel=${encodeURIComponent(c.papelId)}`} className={LINK_DE_BOTAO}>
              Ver a conta guardada
            </Link>
          )}
        </>
      }
    >
      <div className="space-y-4" data-conta={c.situacao}>
        <p className="break-words text-sm">
          {c.loja}, {c.agora.nome.toLowerCase()}
        </p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {porQue.length > 0 && (
          <Secao titulo="Por que mudou">
            <ul className="divide-y divide-border">
              {porQue.map((p) => (
                <li key={p.chave} data-parte={p.chave} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0">
                  <span className="min-w-0 flex-1 basis-52">
                    <b className="block break-words">{p.titulo}</b>
                    <span className="block break-words">{p.texto}</span>
                  </span>
                  <Valor forte>{emReais(p.centavos)}</Valor>
                </li>
              ))}
            </ul>
          </Secao>
        )}
        {presidente && c.luz && <Iluminacao c={c} aoReler={aoReler} />}
        <Secao titulo="A conta">
          <ListaDados<LinhaDaConta>
            legenda={c.antes ? `${O_NOME[c.tipo]}: ${c.antes.nome.toLowerCase()} e ${c.agora.nome.toLowerCase()}` : `${O_NOME[c.tipo]} de ${c.agora.nome.toLowerCase()}`}
            linhas={linhasDaConta(c)}
            chave={(l) => l.oQue}
            nome={(l) => l.oQue}
            colunas={[
              { titulo: 'O quê', celula: (l) => <b className="break-words">{l.oQue}</b> },
              ...(c.antes ? [{ titulo: c.antes.nome, celula: (l: LinhaDaConta) => <span className="break-words">{l.antes}</span> }] : []),
              { titulo: c.agora.nome, celula: (l) => <span className="break-words">{l.agora}</span> },
            ]}
          />
          {c.vendaPct !== null && <p className="break-words text-sm">{vendaNoPeriodo(c.vendaPct)}</p>}
        </Secao>
        {c.tipo === 'agua' && relogio && (
          <Secao titulo="O relógio da água">
            <p className="break-words text-sm">{relogio}</p>
            <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoVerORelogio}>
              Ver o relógio
            </Button>
          </Secao>
        )}
        {c.branca && <TarifaBranca b={c.branca} horarios={horarios} />}
        {fazer.length > 0 && (
          <Secao titulo="O que dá para fazer">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {fazer.map((f) => (
                <li key={f} className="break-words">
                  {f}
                </li>
              ))}
            </ul>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}

/** A iluminação da rua vem impressa na conta, e o leitor não a separa: a pessoa copia. Sem ela, o reajuste e o consumo ficam juntos. */
function Iluminacao({ c, aoReler }: { c: ContaNaTela; aoReler: () => void }) {
  const meses = [...(c.antes && c.luz?.antes ? [{ m: c.antes, centavos: c.luz.antes.iluminacaoCentavos }] : []), { m: c.agora, centavos: c.luz!.agora.iluminacaoCentavos }];
  return (
    <Secao titulo="Iluminação da rua">
      <p className="break-words text-sm">Copie da conta o valor da iluminação pública. Com ele, eu separo o reajuste do consumo.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {meses.map(({ m, centavos }) => (
          <CampoDaIluminacao key={m.mes} loja={c.unidadeId} mes={m.mes} nome={m.nome} centavos={centavos} aoReler={aoReler} />
        ))}
      </div>
    </Secao>
  );
}

function CampoDaIluminacao({ loja, mes, nome, centavos, aoReler }: { loja: string; mes: string; nome: string; centavos: number | null; aoReler: () => void }) {
  const id = useId();
  const [texto, setTexto] = useState(reaisNoCampo(centavos));
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const escrito = centavosDoCampo(texto);
  const salvar = async () => {
    if (indo) return;
    if (escrito === undefined) {
      setErro('Escreva o valor em reais, ou deixe vazio.');
      document.getElementById(id)?.focus();
      return;
    }
    setIndo(true);
    setErro('');
    try {
      await apiConsumo.iluminacao(loja, mes, escrito);
      toast.success(escrito === null ? 'Valor apagado.' : 'Guardado. Refiz a conta.');
      aoReler();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui guardar agora.'));
    } finally {
      setIndo(false);
    }
  };
  return (
    <form
      noValidate
      className="min-w-0 space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        void salvar();
      }}
    >
      <Label htmlFor={id}>{nome}, em reais</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          className="w-auto min-w-0 flex-1 basis-28"
          inputMode="decimal"
          autoComplete="off"
          value={texto}
          placeholder="75,00"
          aria-invalid={!!erro || undefined}
          aria-describedby={erro ? `${id}-erro` : undefined}
          onChange={(e) => {
            setTexto(e.target.value);
            setErro('');
          }}
        />
        <Button type="submit" variant="outline" className={BOTAO_DO_PE} aria-label={`Salvar a iluminação da rua de ${nome.toLowerCase()}`} disabled={indo || escrito === centavos}>
          Salvar
        </Button>
      </div>
      {erro && (
        <p id={`${id}-erro`} role="alert" className="break-words text-sm font-semibold">
          {erro}
        </p>
      )}
    </form>
  );
}

function TarifaBranca({ b, horarios }: { b: NonNullable<ContaNaTela['branca']>; horarios: TelaDoConsumo['horariosDaBranca'] }) {
  const [aberta, setAberta] = useState(false);
  const id = useId();
  const d = b.diferencaCentavos;
  return (
    <Secao titulo="A tarifa branca">
      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-expanded={aberta} aria-controls={id} onClick={() => setAberta((v) => !v)}>
        Fazer a conta da tarifa branca
      </Button>
      <div id={id} hidden={!aberta} className="space-y-3">
        <Pares>
          <Par rotulo="Hoje">
            <Valor>{emReais(b.hojeCentavos)}</Valor>
          </Par>
          <Par rotulo="Na tarifa branca">
            <Valor>{emReais(b.brancaCentavos)}</Valor>
          </Par>
          <Par rotulo="Diferença">
            {d === 0 ? (
              'Daria no mesmo'
            ) : (
              <>
                <Valor forte>{emReais(Math.abs(d))}</Valor> a {d > 0 ? 'mais' : 'menos'} por mês
              </>
            )}
          </Par>
        </Pares>
        <p className="break-words text-sm">{d > 0 ? 'Para esta loja, não vale: o jantar cai no horário caro.' : d < 0 ? 'Pode valer. Peça à distribuidora a conta com o seu medidor antes de trocar.' : 'Não compensa trocar.'}</p>
        <p className={`break-words text-sm ${texto2}`}>É uma simulação, pelo horário comum de um restaurante, e só da energia. Se o seu for outro, confirme com a distribuidora. Contei assim:</p>
        <ul className={`list-disc space-y-1 pl-5 text-sm ${texto2}`}>
          {horarios.map((h) => (
            <li key={h.nome} className="break-words">
              {linhaDoHorario(h)}
            </li>
          ))}
        </ul>
      </div>
    </Secao>
  );
}

