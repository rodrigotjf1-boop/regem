'use client';

import { useId, useState } from 'react';
import { Quadro } from '@/components/cozinha/pecas';
import { LinhasDaFicha } from '@/components/manutencao/pecas';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { emFrase } from '@/lib/manutencao';
import { corpoDoConserto, corpoDoPrecoDeUmNovo, faltaNoConserto, faltaNoPrecoDeUmNovo, reaisNoCampo, type ConsertoNaTela, type Decisao, type TelaDoConserto } from '@/lib/manutencao-nuvem';
import { Campo, useEnvio } from './pecas';

// OS DIÁLOGOS DO QUE O APARELHO JÁ CUSTOU (MT-7): o conserto feito, o preço de um novo igual, a decisão e o desfazer. Cada um fica com o que a
// pessoa viu ao abrir: se alguém anotou no meio, o servidor avisa e a ficha relê.

interface DoQuadro {
  d: TelaDoConserto;
  aoMudar: () => void;
  aoFechar: () => void;
}

/** `c`: o conserto que falta anotar, ou o que se corrige; nulo = um novo, com ou sem pedido. */
export function DialogoAnotarConserto({ d, c, aoMudar, aoFechar }: DoQuadro & { c: ConsertoNaTela | null }) {
  const [doPedido, doDia, daPeca, doPreco] = [useId(), useId(), useId(), useId()];
  const [campos, setCampos] = useState({ dia: c?.dia ?? d.hoje, peca: c?.peca ?? '', reais: reaisNoCampo(c?.valorCentavos), pedidoId: c?.pedidoId ?? '' });
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<typeof campos>) => setCampos((antes) => ({ ...antes, ...mais }));
  const guardar = () => {
    const falta = faltaNoConserto(campos);
    if (falta) return setErro(falta);
    void mandar((id) => api.anotarConserto(d.id, corpoDoConserto({ id, versao: d.versao, noLugarDe: c?.anotacaoId ?? null }, campos)));
  };
  return (
    <Quadro titulo={c?.anotacaoId ? 'Corrigir o conserto' : 'Anotar um conserto'} botao="Guardar" pronto={!!campos.dia} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <p className="break-words">
        <b>{d.nome}</b>.
      </p>
      {!c && d.pedidos.length > 0 && (
        <Campo id={doPedido} rotulo="É de qual pedido de conserto?">
          <Select
            id={doPedido}
            data-foco-inicial
            value={campos.pedidoId}
            onChange={(e) => mudar({ pedidoId: e.target.value, dia: d.pedidos.find((x) => x.id === e.target.value)?.dia ?? campos.dia })}
          >
            <option value="">De nenhum</option>
            {d.pedidos.map((x) => (
              <option key={x.id} value={x.id}>
                {x.titulo}, {x.quando}
              </option>
            ))}
          </Select>
        </Campo>
      )}
      <Campo id={doDia} rotulo="Quando foi">
        <Input id={doDia} data-foco-inicial={!!c || !d.pedidos.length || undefined} type="date" required max={d.hoje} className="max-w-52" value={campos.dia} onChange={(e) => mudar({ dia: e.target.value })} />
      </Campo>
      <Campo id={daPeca} rotulo="Que peça foi (opcional)">
        <Input id={daPeca} autoComplete="off" maxLength={120} value={campos.peca} placeholder="Exemplo: ventilador" onChange={(e) => mudar({ peca: e.target.value })} />
      </Campo>
      {d.pode.valores && (
        <Campo id={doPreco} rotulo="Quanto custou (opcional)" dica="Se não souber, deixe em branco: dá para pôr depois.">
          <InputMoeda id={doPreco} className="max-w-52" value={campos.reais} onChange={(reais) => mudar({ reais })} />
        </Campo>
      )}
    </Quadro>
  );
}

/** Quem informa é uma pessoa, com o dia: o Regem não estima preço. */
export function DialogoPrecoDeUmNovo({ d, aoMudar, aoFechar }: DoQuadro) {
  const [doPreco, doDia] = [useId(), useId()];
  const [reais, setReais] = useState(reaisNoCampo(d.novo?.valorCentavos));
  const [dia, setDia] = useState(d.hoje);
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const guardar = () => {
    const falta = faltaNoPrecoDeUmNovo(reais);
    if (falta) return setErro(falta);
    void mandar((id) => api.precoDeUmNovo(d.id, corpoDoPrecoDeUmNovo(id, d.versao, dia, reais)));
  };
  return (
    <Quadro titulo="Quanto custa um novo igual?" botao="Guardar" pronto={!!reais && !!dia} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <p className="break-words">
        <b>{d.nome}</b>.
      </p>
      <Campo id={doDia} rotulo="Quando você viu o preço">
        <Input id={doDia} data-foco-inicial type="date" required max={d.hoje} className="max-w-52" value={dia} onChange={(e) => setDia(e.target.value)} />
      </Campo>
      <Campo id={doPreco} rotulo="Preço de um igual">
        <InputMoeda id={doPreco} className="max-w-52" value={reais} onChange={setReais} />
      </Campo>
      <p className={`break-words ${texto2}`}>Fica com o seu nome e o dia. Depois de 6 meses, eu pergunto se ainda é esse.</p>
    </Quadro>
  );
}

const DA_DECISAO: Record<Decisao, { titulo: string; texto: string }> = {
  consertar: { titulo: 'Vou consertar', texto: 'Fica anotado com o seu nome. A pergunta só volta se a conta subir mais.' },
  trocar: { titulo: 'Vou trocar', texto: 'Fica anotado com o seu nome. Quando o novo chegar, cadastre ele pela foto e tire este de uso.' },
};
export function DialogoDaDecisao({ d, qual, aoMudar, aoFechar }: DoQuadro & { qual: Decisao }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  const { conta } = d;
  if (!conta || conta.pct === null) return null;
  const { pct } = conta;
  return (
    <Quadro
      titulo={DA_DECISAO[qual].titulo}
      botao="Anotar"
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => api.decidir(d.id, { id, versao: d.versao, decisao: qual, pct }))}
    >
      <p className="break-words">
        <b>{d.nome}</b>.
      </p>
      <LinhasDaFicha linhas={conta.linhas} />
      <p className="break-words">{DA_DECISAO[qual].texto}</p>
      <p className={`break-words ${texto2}`}>{conta.dica}</p>
    </Quadro>
  );
}

/** Tira uma anotação: o que foi escrito continua guardado, e deixa de contar. */
export function DialogoDesfazerAnotacao({ d, anotacaoId, oQue, aoMudar, aoFechar }: DoQuadro & { anotacaoId: string; oQue: string }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro
      titulo="Desfazer esta anotação?"
      botao="Desfazer"
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => api.desfazerAnotacao(d.id, { id, versao: d.versao, anotacaoId }))}
    >
      <p className="break-words">
        <b>{d.nome}</b>. {emFrase(oQue)}.
      </p>
      <p className="break-words">Ela sai da conta deste aparelho. Dá para anotar de novo quando quiser.</p>
    </Quadro>
  );
}
