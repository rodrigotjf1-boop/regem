'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, brl, texto2 } from '@/components/ui/lista';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { CREDITOS, type ContaPronta, type CreditoDasCompras, type DentroOuFora, type LinhaDaConta } from '@/lib/conferencia-fiscal';
import { cn } from '@/lib/utils';
import { DialogoDaConta } from './dialogo-da-conta';
import { Faixa } from './faixa';
import { Fontes } from './fontes';
import { useBaixarPlanilha } from './use-baixar-planilha';

const ROTULO_DO_CREDITO: Record<CreditoDasCompras, string> = { nenhuma: 'Nenhuma', metade: 'Metade', todas: 'Todas (o máximo)' };

/**
 * NOTAS FISCAIS › POR DENTRO × POR FORA (FR-7), só para o presidente: a conta com os números da loja. As contas, as frases e o que a conta
 * não sabe vêm prontos do servidor; a tela não diz qual lado escolher.
 */
export function ContaDentroFora() {
  const leitura = useLeitura(() => apiConferenciaFiscal.dentroOuFora(), 'dentro-ou-fora');
  return (
    <div className="space-y-4">
      <p className={`text-sm ${texto2}`}>
        A partir de 2027, a loja do Simples pode pagar o IBS e a CBS dentro do DAS, como hoje, ou por fora, no regime regular. O Regem monta a
        conta com os números da loja. Quem escolhe é você com o contador, no portal do Simples.
      </p>
      <Parte leitura={leitura} oQue="a conta por dentro e por fora">
        {(d) => (
          <div className="space-y-4">
            <Janela janela={d.janela} />
            {d.situacao === 'pronta' ? <Pronta d={d} /> : <SemConta d={d} />}
          </div>
        )}
      </Parte>
    </div>
  );
}

function Janela({ janela }: { janela: DentroOuFora['janela'] }) {
  if (!janela) return null;
  return (
    <Faixa tom="info" titulo={janela.titulo} texto={janela.texto}>
      <Fontes fontes={janela.fontes} />
    </Faixa>
  );
}

function SemConta({ d }: { d: Exclude<DentroOuFora, ContaPronta> }) {
  return (
    <Card className="flex flex-col items-center gap-2 p-6 text-center text-sm">
      <b className="font-display text-lg">{d.titulo}</b>
      <p className={texto2}>{d.texto}</p>
      {d.onde && (
        <Link href={d.onde.rota} className={buttonVariants({ variant: 'outline', className: 'h-auto min-h-11 whitespace-normal' })}>
          {d.onde.texto}
        </Link>
      )}
    </Card>
  );
}

function Pronta({ d }: { d: ContaPronta }) {
  const [credito, setCredito] = useState<CreditoDasCompras>('todas');
  // O diálogo fica com a conta do clique: a releitura por baixo não troca o que a pessoa vai mandar (V141).
  const [mandando, setMandando] = useState<ContaPronta | null>(null);
  const planilha = useBaixarPlanilha(() => apiConferenciaFiscal.planilhaDaConta());
  const fora = d.fora[credito];
  const comprido = 'h-auto min-h-11 whitespace-normal';
  return (
    <>
      <div className="space-y-4">
        <p className="text-sm">
          <b>{d.quem}</b> · {d.periodo}.
        </p>
        <div className="space-y-2">
          <p id="conta-credito" className="text-sm font-semibold">
            Compras que dão crédito
          </p>
          <div role="group" aria-labelledby="conta-credito" className="flex flex-wrap gap-2">
            {CREDITOS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === credito}
                onClick={() => setCredito(c)}
                className={cn(
                  'min-h-10 rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  c === credito ? 'border-foreground bg-foreground text-background' : `border-input bg-card ${texto2} hover:text-foreground`,
                )}
              >
                {ROTULO_DO_CREDITO[c]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Lado titulo="Por dentro, como hoje" apoio="Tudo no DAS." linhas={d.dentro.linhas} total={d.dentro.totalCentavos} />
          <Lado titulo="Por fora, no regime regular" apoio="O DAS menor, e o IBS e a CBS à parte." linhas={fora.linhas} total={fora.totalCentavos} />
        </div>
        <div role="status" data-resultado-da-conta>
          <Faixa tom="marca" titulo={fora.titulo} texto={fora.texto} />
        </div>

        <section className="space-y-2" aria-labelledby="conta-numeros">
          <h2 id="conta-numeros" className="font-display text-lg font-bold">
            Os números da loja, na média de um mês
          </h2>
          <ListaDados<ContaPronta['numeros'][number]>
            legenda="Os números usados na conta"
            linhas={d.numeros}
            chave={(n) => n.chave}
            nome={(n) => n.titulo}
            colunas={[
              { titulo: 'Número', celula: (n) => <b className="break-words">{n.titulo}</b> },
              { titulo: 'Valor', celula: (n) => <span className="font-mono">{n.centavos == null ? '—' : brl(n.centavos / 100)}</span> },
              { titulo: 'De onde vem', inteira: true, celula: (n) => n.deOnde },
              { titulo: 'Por fora, o que acontece', inteira: true, celula: (n) => n.porFora },
            ]}
          />
          <Fontes fontes={d.fontes} />
        </section>

        <div className="flex flex-wrap gap-2">
          <Button type="button" className={comprido} onClick={() => setMandando(d)}>
            Mandar a conta ao contador
          </Button>
          <Button type="button" variant="outline" className={comprido} disabled={planilha.baixando} onClick={planilha.baixar}>
            {planilha.baixando ? 'Baixando…' : 'Baixar a planilha'}
          </Button>
        </div>
        {planilha.erro && !mandando && <Faixa tom="critico" texto={planilha.erro} alerta />}

        <section className="space-y-2" aria-labelledby="conta-nao-sabe">
          <h2 id="conta-nao-sabe" className="font-display text-lg font-bold">
            O que a conta não sabe
          </h2>
          <Card className="p-4 text-sm">
            <ul className="list-disc space-y-2 pl-5">
              {d.naoSabe.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Card>
        </section>
      </div>
      {mandando && <DialogoDaConta d={mandando} planilha={planilha} aoFechar={() => setMandando(null)} />}
    </>
  );
}

function Lado({ titulo, apoio, linhas, total }: { titulo: string; apoio: string; linhas: LinhaDaConta[]; total: number }) {
  return (
    <Card className="min-w-0 space-y-3 p-4 text-sm">
      <div>
        <h2 className="font-display text-base font-bold">{titulo}</h2>
        <p className={texto2}>{apoio}</p>
      </div>
      <dl>
        {linhas.map((l) => (
          <div key={l.rotulo} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-t border-border py-2">
            <dt className="min-w-0 break-words">
              {l.rotulo}
              {l.detalhe && <span className={`block text-xs ${texto2}`}>{l.detalhe}</span>}
            </dt>
            <dd className="ml-auto font-mono">{brl(l.centavos / 100)}</dd>
          </div>
        ))}
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-t-2 border-foreground pt-2 font-bold">
          <dt>Total</dt>
          <dd className="ml-auto font-mono">{brl(total / 100)}</dd>
        </div>
      </dl>
    </Card>
  );
}
