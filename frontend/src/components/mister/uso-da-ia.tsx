'use client';

import { useEffect, useId, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo, hojeIso } from '@/components/ui/lista';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { SkeletonList } from '@/components/ui/skeleton';
import { Colunas, type Ponto } from '@/components/relatorios/graficos';
import { useLeitura } from '@/components/relatorios/leitura';

// MISTER › IA E USO › O QUE A IA FEZ (D-AG-79; protótipo `mockups/regem-mister.html`, parte "IA e uso"): o que foi feito, quantas vezes e quanto custou, em
// reais pelo dólar do Banco Central. O modelo e o detalhe do consumo ficaram no console da DMS. Os nomes, as contagens e as somas vêm prontos do servidor
// (`modules/ia/uso-por-resultado.ts`): aqui só se escreve. O valor nunca vira zero quando não é zero.

type Dinheiro = { valor: number; menosDeUmCentavo: boolean };
type Total = { valor: Dinheiro; porContaDaRegem: Dinheiro | null; faltaPreco: boolean };
type Item = { id: string; nome: string; quantas: number | null; detalhe: string | null; valor: Dinheiro | null; porContaDaRegem: Dinheiro | null; faltaPreco: boolean };
type Uso = {
  de: string;
  ate: string;
  origem: 'propria' | 'incluida' | null;
  moeda: 'BRL' | 'USD';
  dolar: { venda: number; dia: string } | null;
  itens: Item[];
  total: Total;
  dias: { dia: string; valor: number }[];
  mes: Total & { de: string; ate: string; passado: Total & { de: string; ate: string } };
};

const ATALHOS = [
  { rotulo: 'Hoje', dias: 0 },
  { rotulo: '7 dias', dias: 6 },
  { rotulo: '30 dias', dias: 29 },
] as const;
const menosDias = (iso: string, dias: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);
const diaEMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const porExtenso = (iso: string) => `${diaEMes(iso)}/${iso.slice(0, 4)}`;
const entre = (de: string, ate: string) => (de === ate ? `em ${diaEMes(de)}` : `de ${diaEMes(de)} a ${diaEMes(ate)}`);

type Moeda = Uso['moeda'];
const numero = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escrever = (v: number, m: Moeda) => `${m === 'BRL' ? 'R$' : 'US$'}\u00a0${numero(v)}`;
const dinheiro = (d: Dinheiro, m: Moeda) => (d.menosDeUmCentavo ? `menos de ${escrever(0.01, m)}` : escrever(d.valor, m));
const nada = (t: Total) => t.valor.valor === 0 && !t.valor.menosDeUmCentavo;

async function buscar(de: string, ate: string): Promise<Uso> {
  try {
    return (await api.get(`/ia/uso?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`)) as Uso;
  } catch (e) {
    // A falha do servidor sem motivo próprio não diz nada a quem lê: fica a frase da tela.
    throw e instanceof ApiError && e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR') ? new Error('O servidor não respondeu. Tente de novo em instantes.') : e;
  }
}

export function UsoDaIa() {
  const [idDe, idAte] = [useId(), useId()];
  // A data de hoje fica fora do primeiro desenho da tela (V35): entra depois de montar.
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  useEffect(() => {
    const hoje = hojeIso();
    setAte(hoje);
    setDe(menosDias(hoje, 29));
  }, []);
  const invertido = !!de && !!ate && de > ate;
  const { dados: uso, erro, semAcesso, recarregar } = useLeitura(() => buscar(de, ate), de && ate && !invertido ? `${de}|${ate}` : '');
  const falhou = erro || (semAcesso ? 'Só o presidente da empresa vê esta parte.' : '');

  const hoje = ate ? hojeIso() : '';
  const atalho = (dias: number) => {
    const h = hojeIso();
    setAte(h);
    setDe(menosDias(h, dias));
  };

  return (
    <Card className="p-5">
      <section aria-labelledby="o-que-a-ia-fez">
        <h2 id="o-que-a-ia-fez" className="font-display text-lg font-bold">
          O que a IA fez e quanto custou
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">A conta daqui é aproximada. A de verdade é a da empresa de IA, que cobra em dólar.</p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="grid w-full max-w-[11rem] gap-1.5">
            <Label htmlFor={idDe}>De</Label>
            <Input id={idDe} type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} />
          </div>
          <div className="grid w-full max-w-[11rem] gap-1.5">
            <Label htmlFor={idAte}>Até</Label>
            <Input id={idAte} type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Atalhos de período">
            {ATALHOS.map((a) => (
              <Button key={a.rotulo} type="button" variant="outline" aria-pressed={!!hoje && ate === hoje && de === menosDias(hoje, a.dias)} onClick={() => atalho(a.dias)}>
                {a.rotulo}
              </Button>
            ))}
          </div>
        </div>
        {invertido && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            A data inicial vem depois da final.
          </p>
        )}

        <div className="mt-4">
          {!uso && !falhou && !invertido && <SkeletonList rows={3} />}
          {falhou && (
            <EmptyState
              icon="⚠️"
              title="Não consegui ler o uso agora."
              description={falhou}
              action={
                <Button type="button" variant="outline" onClick={recarregar}>
                  Tentar de novo
                </Button>
              }
            />
          )}
          {uso && <Resposta uso={uso} />}
        </div>
      </section>
    </Card>
  );
}

function Resposta({ uso }: { uso: Uso }) {
  if (!uso.itens.length && uso.origem === null && nada(uso.mes) && nada(uso.mes.passado))
    return <EmptyState icon="🔑" title="A IA ainda não está ligada na sua empresa." description="Cadastre a chave de IA, aqui em cima. Depois, esta parte mostra o que foi feito e quanto custou." />;
  return (
    <div className="space-y-5">
      {uso.origem === 'incluida' && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          <strong>A IA está incluída pela Regem.</strong> O que for usado assim não é cobrado da sua empresa. O valor aparece só para você acompanhar.
        </p>
      )}
      <EsteMes uso={uso} />
      {uso.itens.length === 0 ? <EmptyState icon="📊" title="A IA não foi usada neste período." /> : <NoPeriodo uso={uso} />}
      <p className="text-xs text-muted-foreground">
        {uso.dolar
          ? `Em reais pelo dólar do Banco Central de ${porExtenso(uso.dolar.dia)}: R$\u00a0${uso.dolar.venda.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}.`
          : 'Os valores estão em dólar: o Regem ainda não recebeu a cotação do Banco Central. Assim que ela chegar, aparecem em reais.'}
        {uso.total.faltaPreco && ' Uma parte do uso ainda não tem preço na nossa tabela e ficou fora das somas.'}
      </p>
    </div>
  );
}

/** Este mês até hoje, ao lado do mesmo período do mês passado: os dois valores sempre escritos, e a diferença em dinheiro. */
function EsteMes({ uso }: { uso: Uso }) {
  const { mes, moeda } = uso;
  const diferenca = Math.round((mes.valor.valor - mes.passado.valor.valor) * 100) / 100;
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-uso="mes">
      <div className="rounded-lg border border-border p-4">
        <dt className="text-sm font-semibold">Este mês</dt>
        <dd className="mt-1">
          <span className="break-words font-mono text-2xl font-bold">{nada(mes) ? 'nada' : dinheiro(mes.valor, moeda)}</span> <span className="text-sm">até hoje</span>
          {mes.porContaDaRegem && !nada(mes) && uso.origem !== 'incluida' && <span className="mt-1 block text-sm text-muted-foreground">{dinheiro(mes.porContaDaRegem, moeda)} disso foi por conta da Regem.</span>}
        </dd>
      </div>
      <div className="rounded-lg border border-border p-4">
        <dt className="text-sm font-semibold">No mesmo período do mês passado</dt>
        <dd className="mt-1">
          <span className="break-words font-mono text-2xl font-bold">{nada(mes.passado) ? 'nada' : dinheiro(mes.passado.valor, moeda)}</span> <span className="text-sm">{entre(mes.passado.de, mes.passado.ate)}</span>
          {!nada(mes) && !nada(mes.passado) && (
            <span className="mt-1 block text-sm text-muted-foreground">
              {diferenca === 0 ? 'Este mês está no mesmo valor.' : `Este mês está ${escrever(Math.abs(diferenca), moeda)} ${diferenca > 0 ? 'acima' : 'abaixo'}.`}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}

function NoPeriodo({ uso }: { uso: Uso }) {
  const { moeda, total } = uso;
  const colunas: Column<Item>[] = [
    {
      key: 'nome',
      header: 'O que foi feito',
      render: (i) => (
        <span className="block min-w-0">
          <strong className="break-words">{i.nome}</strong>
          {i.detalhe && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{i.detalhe}</span>}
        </span>
      ),
    },
    { key: 'quantas', header: 'Quantas vezes', align: 'right', mono: true, render: (i) => (i.quantas === null ? <span className="font-sans text-muted-foreground">sem contagem</span> : i.quantas.toLocaleString('pt-BR')) },
    {
      key: 'valor',
      header: 'Quanto custou',
      align: 'right',
      mono: true,
      render: (i) => (
        <span className="inline-flex flex-col items-end gap-1">
          {i.valor ? dinheiro(i.valor, moeda) : <span className="font-sans text-muted-foreground">ainda sem preço</span>}
          {uso.origem !== 'incluida' && i.porContaDaRegem && i.valor && (
            <span className="font-sans">
              <Selo tom="info">{i.porContaDaRegem.valor === i.valor.valor ? 'por conta da Regem' : `${dinheiro(i.porContaDaRegem, moeda)} por conta da Regem`}</Selo>
            </span>
          )}
        </span>
      ),
    },
  ];
  const daEmpresa = Math.round((total.valor.valor - (total.porContaDaRegem?.valor ?? 0)) * 100) / 100;
  return (
    <div className="space-y-5">
      <div data-uso="itens">
        <h3 className="mb-2 font-display text-base font-bold">{uso.de === uso.ate ? `No dia ${diaEMes(uso.de)}` : `No período, ${entre(uso.de, uso.ate)}`}</h3>
        <ResponsiveTable caption="O que a IA fez no período, quantas vezes e quanto custou" columns={colunas} rows={uso.itens} rowKey={(i) => i.id} />
        <p className="mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm font-semibold">
          <span>
            Total do período: <span className="font-mono">{dinheiro(total.valor, moeda)}</span>
          </span>
          {total.porContaDaRegem && uso.origem !== 'incluida' && (
            <span>
              Na sua conta: <span className="font-mono">{escrever(daEmpresa, moeda)}</span> · por conta da Regem: <span className="font-mono">{dinheiro(total.porContaDaRegem, moeda)}</span>
            </span>
          )}
        </p>
      </div>
      {uso.dias.length > 1 && !nada(total) && <NoTempo uso={uso} />}
    </div>
  );
}

/** Por dia (até dois meses) ou por mês, com o número escrito e "Ver em tabela": a peça dos relatórios, como no gasto do WhatsApp. */
function NoTempo({ uso }: { uso: Uso }) {
  const porMes = uso.dias.length > 62;
  const m = new Map<string, number>();
  for (const d of uso.dias) {
    const chave = porMes ? `${d.dia.slice(5, 7)}/${d.dia.slice(2, 4)}` : diaEMes(d.dia);
    m.set(chave, (m.get(chave) ?? 0) + Math.round(d.valor * 100));
  }
  const pontos: Ponto[] = [...m.entries()].map(([rotulo, centavos]) => ({ rotulo, valor: centavos, texto: escrever(centavos / 100, uso.moeda) }));
  const titulo = porMes ? 'Mês a mês' : 'Dia a dia';
  return (
    <div className="space-y-2" data-uso="tempo">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      <Colunas legenda={`Quanto a IA custou, ${titulo.toLowerCase()}`} pontos={pontos} cabecalho={[porMes ? 'Mês' : 'Dia', 'Quanto custou']} />
    </div>
  );
}
