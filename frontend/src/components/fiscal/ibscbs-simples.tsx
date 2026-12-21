'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/* eslint-disable @typescript-eslint/no-explicit-any */

const selectCls = 'flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm';

/** "2027-03" → "03/2027". */
const mesAno = (c: unknown) => (typeof c === 'string' && /^\d{4}-\d{2}$/.test(c) ? `${c.slice(5)}/${c.slice(0, 4)}` : '—');
/** "0.6132" → "0,6132%". */
const pct = (v: unknown) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);
const reais = (v: unknown) =>
  v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * IBS e CBS na NFC-e da loja do SIMPLES (mig 601; regras em `backend/src/modules/fiscal/ibscbs-simples.ts`): o regime, a
 * atividade, a RBT12 do PGDAS-D de uma competência e a alíquota do mês que a nuvem calculou. A partir de 01/03/2027 a nota de
 * produção sem a alíquota do mês é recusada — por isso a foto aparece aqui com o motivo, quando não há.
 */
export function IbsCbsSimples({ f, set }: { f: any; set: (patch: any) => void }) {
  const foto = f.ibscbsAliquota && typeof f.ibscbsAliquota === 'object' ? f.ibscbsAliquota : null;
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3 sm:col-span-2" aria-labelledby="fiscal-ibscbs-titulo">
      <legend id="fiscal-ibscbs-titulo" className="px-1 text-sm font-semibold">
        IBS e CBS no Simples (reforma tributária)
      </legend>
      <p className="text-[11px] text-muted-foreground">
        A partir de 01/03/2027 a NFC-e da loja do Simples leva o IBS e a CBS em cada item, com a alíquota do mês tirada da
        receita dos últimos 12 meses (RBT12). Sem a alíquota do mês, a nota de produção não sai. Confira com o contador.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="fiscal-ibscbs-regime" className="text-xs">Regime do IBS/CBS</Label>
          <select
            id="fiscal-ibscbs-regime"
            className={selectCls}
            value={f.ibscbsRegime ?? 'sn_sem_regular'}
            onChange={(e) => set({ ibscbsRegime: e.target.value })}
          >
            <option value="sn_sem_regular">Pelo Simples, no DAS (sem o regime regular)</option>
            <option value="sn_com_regular">Regime regular (o Regem ainda não emite assim)</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="fiscal-ibscbs-ativ" className="text-xs">Atividade do Simples na nota</Label>
          <select
            id="fiscal-ibscbs-ativ"
            className={selectCls}
            value={f.ibscbsAtivSn ?? '01'}
            onChange={(e) => set({ ibscbsAtivSn: e.target.value })}
          >
            <option value="01">01 — Venda de mercadorias (Anexo I)</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="fiscal-ibscbs-rbt12" className="text-xs">RBT12 do PGDAS-D (R$)</Label>
          <Input
            id="fiscal-ibscbs-rbt12"
            inputMode="decimal"
            value={f.ibscbsRbt12PgdasTexto ?? ''}
            onChange={(e) => set({ ibscbsRbt12PgdasTexto: e.target.value })}
            placeholder="vazio = o Regem soma as vendas"
            aria-describedby="fiscal-ibscbs-rbt12-ajuda"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="fiscal-ibscbs-rbt12-comp" className="text-xs">Competência dessa RBT12</Label>
          <Input
            id="fiscal-ibscbs-rbt12-comp"
            type="month"
            value={f.ibscbsRbt12PgdasComp ?? ''}
            onChange={(e) => set({ ibscbsRbt12PgdasComp: e.target.value })}
            aria-describedby="fiscal-ibscbs-rbt12-ajuda"
          />
        </div>
        <p id="fiscal-ibscbs-rbt12-ajuda" className="text-[11px] text-muted-foreground sm:col-span-2">
          A RBT12 do PGDAS-D vale só para o mês informado e vence a que o Regem calcula. Enquanto o Regem não tiver as vendas
          dos 12 meses (loja nova no Regem ou empresa com menos de um ano), informe a do PGDAS-D a cada mês.
        </p>
      </div>
      <div className="rounded-md bg-muted/40 p-3 text-xs" role="status" aria-live="polite">
        {!foto ? (
          <p className="text-muted-foreground">A alíquota do mês ainda não foi calculada — ela sai ao salvar e no começo de cada mês.</p>
        ) : foto.motivo ? (
          <p>
            <span className="font-semibold">Sem a alíquota de {mesAno(foto.competencia)}:</span> {foto.motivo}
          </p>
        ) : (
          <p>
            <span className="font-semibold">Alíquota de {mesAno(foto.competencia)}:</span> faixa {foto.faixa}, efetiva{' '}
            {pct(foto.efetiva)} — CBS {pct(foto.pCBSSN)} e IBS {pct(foto.pIBSSN)} sobre o valor de cada item. RBT12{' '}
            {reais(foto.rbt12)} ({foto.origem === 'pgdas' ? 'do PGDAS-D informado' : 'pelas vendas no Regem'}).
          </p>
        )}
      </div>
    </fieldset>
  );
}
