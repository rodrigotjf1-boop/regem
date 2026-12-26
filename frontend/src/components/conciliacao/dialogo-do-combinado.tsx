'use client';

import { useState } from 'react';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  CONTRATO_MAXIMO,
  corpoDoCombinado,
  diaBr,
  faltaNoCombinado,
  oQueADataMuda,
  PRAZO_MAXIMO,
  primeiroDia,
  taxaNoCampo,
  type FormaCombinada,
  type FormularioDoCombinado,
  type ItemDaTaxa,
  type TaxasDoMes,
} from '@/lib/conciliacao';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { Quadro, useEnvio } from './quadro';

// "MUDAR O COMBINADO" e "INFORMAR O COMBINADO" (CN-4): a taxa e o prazo do contrato, do dia escolhido para a frente, com o PIN. O contrato
// em PDF é opcional. Sem a linha da lista (`item` nulo), a pessoa escolhe a forma e a loja: a que ainda não vendeu não aparece na lista.

export function MudarOCombinado({ t, item, aoFechar, aoFeito, aoReler }: { t: TaxasDoMes; item: ItemDaTaxa | null; aoFechar: () => void; aoFeito: () => void; aoReler: () => void }) {
  const p = usePin(apiConciliacao.pin);
  const [forma, setForma] = useState<string>(item?.forma ?? t.formas[0]?.forma ?? '');
  const [loja, setLoja] = useState<string>(item?.unidadeId ?? t.loja ?? t.lojas[0]?.id ?? '');
  const [f, setF] = useState<FormularioDoCombinado>({
    quemCobra: item?.combinado ? item.quemCobra : '',
    taxa: item?.combinado ? taxaNoCampo(item.combinado.centesimos) : '',
    dias: item?.combinado?.prazoDias != null ? String(item.combinado.prazoDias) : '',
    desde: primeiroDia(t.situacao === 'aberto' ? t.mes : t.hoje.slice(0, 7)),
  });
  const [contrato, setContrato] = useState<File | null>(null);
  const mudar = (campos: Partial<FormularioDoCombinado>) => setF((a) => ({ ...a, ...campos }));

  const daForma = t.formas.find((x) => x.forma === forma);
  const daLoja = daForma?.porLoja.find((x) => x.unidadeId === loja);
  // Com a lista filtrada numa loja, o combinado das outras não veio: só se oferece a loja que dá para salvar.
  const lojas = t.lojas.filter((x) => daForma?.porLoja.some((l) => l.unidadeId === x.id));
  const nome = daForma?.nome ?? item?.nome ?? '';
  const nomeDaLoja = t.lojas.find((x) => x.id === loja)?.nome ?? '';
  // Sem a resposta: gravou quando a versão do combinado desta loja já é outra.
  const jaEOutra = async () => {
    const la = await apiConciliacao.taxas({ mes: t.mes, loja });
    return la.formas.find((x) => x.forma === forma)?.porLoja.find((x) => x.unidadeId === loja)?.versao !== daLoja?.versao;
  };
  const envio = useEnvio<{ feito: string }>({ p, mudou: jaEOutra, aoFeito, aoReler });
  const falta = !daLoja ? 'Escolha a forma e a loja.' : contrato && contrato.size > CONTRATO_MAXIMO ? 'O contrato passa de 5 MB. Mande o PDF com até 5 MB.' : faltaNoCombinado(f);
  const comecou = !!(f.quemCobra || f.taxa || f.dias);
  const pronto = !falta && p.completo && !p.travado;
  const enviar = () => {
    if (pronto && daLoja) void envio.mandar(() => apiConciliacao.salvarTaxa(corpoDoCombinado({ unidadeId: loja, forma: forma as FormaCombinada, versao: daLoja.versao }, f, p.pin), contrato));
  };
  return (
    <Quadro
      titulo={`${item?.combinado ? 'Mudar o combinado' : 'Informar o combinado'}${item ? ` · ${nome}` : ''}`}
      resumo={item ? nomeDaLoja : undefined}
      botao="Salvar com o PIN"
      pronto={pronto}
      envio={envio}
      p={p}
      aoFechar={aoFechar}
      aoEnviar={enviar}
      voltarPara="taxas-lista"
    >
      {!item && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FiltroSelect id="combinado-forma" rotulo="Forma" opcoes={t.formas.map((x) => ({ v: x.forma, rotulo: x.nome }))} valor={forma} aoMudar={setForma} />
          <FiltroSelect id="combinado-loja" rotulo="Loja" opcoes={lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={loja} aoMudar={setLoja} />
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="combinado-quem">Quem cobra</Label>
        <Input id="combinado-quem" value={f.quemCobra} maxLength={80} autoComplete="off" placeholder="O nome que está no contrato" onChange={(e) => mudar({ quemCobra: e.target.value })} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="combinado-taxa">Taxa combinada (%)</Label>
          <Input id="combinado-taxa" inputMode="decimal" value={f.taxa} maxLength={7} autoComplete="off" placeholder="2,49" onChange={(e) => mudar({ taxa: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="combinado-dias">Cai em quantos dias</Label>
          <Input id="combinado-dias" type="number" min={0} max={PRAZO_MAXIMO} step={1} inputMode="numeric" value={f.dias} onChange={(e) => mudar({ dias: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="combinado-desde">Vale desde</Label>
          <Input id="combinado-desde" type="date" min="2020-01-01" value={f.desde} onChange={(e) => mudar({ desde: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="combinado-contrato">O contrato (PDF, opcional)</Label>
        <Input id="combinado-contrato" type="file" accept="application/pdf" className="h-auto min-h-11 max-w-full py-2" onChange={(e) => setContrato(e.target.files?.[0] ?? null)} />
        {item?.combinado?.contratoId && <p className={`text-xs ${texto2}`}>Já há um contrato guardado. Sem mandar outro, o combinado novo só fica com ele se valer desde o mesmo dia.</p>}
      </div>
      {daLoja?.proximo && (
        <Faixa tom="info" titulo="Já há um combinado salvo para depois">
          {daLoja.proximo.taxa}, {daLoja.proximo.prazo}, a partir de {diaBr(daLoja.proximo.desde, t.hoje)}. Ele continua valendo desse dia em diante.
        </Faixa>
      )}
      <Faixa tom="info" titulo="O mês fechado não muda">
        {oQueADataMuda(f.desde, t.hoje)}
      </Faixa>
      {falta && comecou && (
        <p role="status" className="break-words font-semibold">
          {falta}
        </p>
      )}
      <BlocoDoPin p={p} id="combinado-pin" oQue="Mudar o combinado" aoConfirmar={enviar} />
    </Quadro>
  );
}
