'use client';

import { useId, useRef, useState } from 'react';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { diaBr, faltaNaQueda, maisDias, MESES, O_MAIOR_DIA, O_MENOR_DIA, type GravadoNoContrato } from '@/lib/contratos-da-loja';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { Campo, CampoDoDia, diaCabe, Escolhas, ligado, SemPartir } from '@/components/dados-da-loja/pecas';
import { Quadro } from '@/components/conciliacao/quadro';
import { recadoDoPe, useTentativa } from '../fiscalizacao/pecas';
import { NO_ALTO, useEnvio, type DoContrato } from './pecas';

// AS DATAS DE UM CONTRATO: conferir a que a leitura achou, com o trecho do papel ao lado, pôr ou corrigir uma, o dia de lembrar, o certificado que chegou, as quedas da
// internet e o contrato que acabou. A data só vale depois de a pessoa dizer que é ela. Os avisos se refazem no servidor.

/** Guardou: fecha, diz o que foi e lê de novo. */
function useFeito({ aoFechar, aoMudar }: Pick<DoContrato, 'aoFechar' | 'aoMudar'>) {
  return (frase: string) => (_: GravadoNoContrato) => {
    toast.success(frase, 7000);
    aoMudar();
    aoFechar();
  };
}

export function JanelaConferir({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  // O que a pessoa veio conferir é o que estava na tela quando ela abriu.
  const lido = useRef(d.preencher?.conferir ?? null).current;
  const [qual, setQual] = useState<'lida' | 'outra_lida' | 'escrita' | null>(lido?.outroDia ? null : 'lida');
  const [escrita, setEscrita] = useState('');
  if (!lido) return null;
  const dia = qual === 'lida' ? lido.dia : qual === 'outra_lida' ? lido.outroDia! : escrita;
  const serve = !!qual && diaCabe(dia, O_MENOR_DIA, O_MAIOR_DIA);
  const opcoes = [
    { v: 'lida' as const, rotulo: `Acaba em ${diaBr(lido.dia)}`, dica: lido.outroDia ? undefined : 'É a data que está no papel' },
    ...(lido.outroDia ? [{ v: 'outra_lida' as const, rotulo: `Acaba em ${diaBr(lido.outroDia)}` }] : []),
    { v: 'escrita' as const, rotulo: 'É outra data', dica: 'Você escreve a do papel' },
  ];
  return (
    <Quadro
      titulo="Conferir a data"
      botao="É esta a data"
      pronto={serve}
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.conferir(d.id, d.versao, dia), feito('Conferida. Os avisos contam a partir dela.'))}
    >
      {lido.trecho ? (
        <figure className="space-y-1 rounded-md border border-border bg-secondary/40 p-3">
          <figcaption className={`text-xs ${texto2}`}>{lido.onde ? `O que o papel diz (${lido.onde.toLowerCase()})` : 'O que o papel diz'}</figcaption>
          <blockquote className="break-words">
            <SemPartir texto={`"${lido.trecho}"`} />
          </blockquote>
        </figure>
      ) : (
        <p className="break-words">{lido.outroDia ? 'Li o papel duas vezes, e as duas datas não bateram. Olhe no papel e diga qual é.' : 'Olhe no papel e diga se é esta.'}</p>
      )}
      <Escolhas legenda="Quando o contrato acaba" opcoes={opcoes} valor={qual} aoMudar={setQual} />
      {qual === 'escrita' && <CampoDoDia id={`${base}-dia`} rotulo="A data que está no papel" valor={escrita} aoMudar={setEscrita} de={O_MENOR_DIA} ate={O_MAIOR_DIA} />}
      <p className={texto2}>Enquanto você não confere, esta data não vale: nenhum aviso sai dela.</p>
    </Quadro>
  );
}

type QualData = 'fim' | 'comeco' | 'mes_reajuste';
export function JanelaDaData({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  const p = useRef(d.preencher).current;
  const [qual, setQual] = useState<QualData>('fim');
  const daAgora = (q: QualData) => (q === 'fim' ? (p?.acabaEm ?? '') : q === 'comeco' ? (p?.comecaEm ?? '') : p?.mesDoReajuste ? String(p.mesDoReajuste) : '');
  const [valor, setValor] = useState(daAgora('fim'));
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const erro = tentou && (qual === 'mes_reajuste' ? !valor : !diaCabe(valor, O_MENOR_DIA, O_MAIOR_DIA)) ? (qual === 'mes_reajuste' ? 'Diga o mês.' : 'Diga a data que está no papel.') : undefined;
  const nova = !p?.acabaEm;
  const guardar = () => {
    tentar();
    if (qual === 'mes_reajuste' ? !valor : !diaCabe(valor, O_MENOR_DIA, O_MAIOR_DIA)) return;
    void envio.mandar(
      () => apiContratos.data(d.id, d.versao, qual === 'mes_reajuste' ? { qual, mes: Number(valor) } : { qual, dia: valor }),
      feito(nova && qual === 'fim' ? 'Guardada. Os avisos contam a partir dela.' : 'Corrigida. Os avisos foram refeitos.'),
    );
  };
  return (
    <Quadro
      titulo={nova ? 'Pôr a data' : 'Corrigir uma data'}
      botao={nova ? 'Guardar' : 'Corrigir'}
      pronto
      envio={{ ...envio, erro: recadoDoPe(erro ? { erro } : {}, envio.erro) }}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={guardar}
    >
      <div ref={caixa} className="space-y-4">
        <Campo id={`${base}-qual`} rotulo="Qual data">
          <Select
            id={`${base}-qual`}
            value={qual}
            onChange={(e) => {
              const q = e.target.value as QualData;
              setQual(q);
              setValor(daAgora(q));
            }}
          >
            <option value="fim">O fim do contrato</option>
            <option value="comeco">O começo do contrato</option>
            {d.tipo === 'aluguel' && <option value="mes_reajuste">O mês do reajuste</option>}
          </Select>
        </Campo>
        {qual === 'mes_reajuste' ? (
          <Campo id={`${base}-mes`} rotulo="O mês que está no papel" erro={erro}>
            <Select id={`${base}-mes`} value={valor} onChange={(e) => setValor(e.target.value)} {...ligado(`${base}-mes`, { erro })}>
              <option value="">Escolha</option>
              {MESES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
          </Campo>
        ) : (
          <CampoDoDia id={`${base}-dia`} rotulo="A data que está no papel" valor={valor} aoMudar={setValor} de={O_MENOR_DIA} ate={O_MAIOR_DIA} erro={erro} />
        )}
        <p className={texto2}>Os avisos mudam junto. Se um aditivo mudou o contrato, vale a data dele.</p>
      </div>
    </Quadro>
  );
}

export function JanelaLembrar({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  const tem = useRef(d.preencher?.dados.lembrarEm ?? '').current;
  const [dia, setDia] = useState(tem);
  const [de, ate] = [maisDias(d.hoje, 1), O_MAIOR_DIA];
  const tira = !dia && !!tem;
  return (
    <Quadro
      titulo={tem ? 'Mudar o lembrete' : 'Lembrar num dia'}
      botao={tira ? 'Tirar o lembrete' : 'Lembrar'}
      pronto={tira || diaCabe(dia, de, ate)}
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.lembrete(d.id, d.versao, dia || null), feito(tira ? 'Tirado. Não lembro mais desse dia.' : `Combinado. Lembro em ${diaBr(dia)}.`))}
    >
      <CampoDoDia
        id={`${base}-dia`}
        rotulo="Em que dia"
        valor={dia}
        aoMudar={setDia}
        de={de}
        ate={ate}
        dica={tem ? 'Apague a data para não lembrar mais.' : 'No dia, isto aparece em "O que pede você".'}
      />
    </Quadro>
  );
}

export function JanelaCertificado({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  const [ate, setAte] = useState('');
  return (
    <Quadro
      titulo="O certificado chegou"
      botao="Guardar"
      pronto={diaCabe(ate, d.hoje, O_MAIOR_DIA)}
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.certificado(d.id, d.versao, ate), feito(`Guardado. Peço o próximo antes de ${diaBr(ate)}.`))}
    >
      <CampoDoDia id={`${base}-ate`} rotulo="Vale até" valor={ate} aoMudar={setAte} de={d.hoje} ate={O_MAIOR_DIA} dica="A validade que está no certificado da Polícia Federal." />
    </Quadro>
  );
}

const OUTRA_HORA = 'outra';
export function JanelaDaQueda({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  // O mesmo toque repetido, depois de uma resposta que se perdeu, é a mesma queda.
  const id = useRef(uuid()).current;
  // As que o Regem viu, como estavam quando a janela abriu. Escolher uma é anotar aquela: o id dela, o dia e as horas.
  const vistas = useRef(d.vistas ?? []).current;
  const [qual, setQual] = useState(vistas.length ? vistas[vistas.length - 1].id : OUTRA_HORA);
  const vista = vistas.find((q) => q.id === qual) ?? null;
  const [f, setF] = useState({ dia: d.hoje, das: '', ate: '' });
  const falta = vista ? {} : faltaNaQueda(f, d.hoje);
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const erros: ReturnType<typeof faltaNaQueda> = tentou ? falta : {};
  const viraODia = !!f.das && !!f.ate && f.ate < f.das;
  const guardar = () => {
    tentar();
    if (Object.keys(falta).length) return;
    void envio.mandar(() => apiContratos.queda(d.id, vista ?? { id, ...f }), feito('Anotada. Ela entra no pedido de desconto.'));
  };
  const hora = (campo: 'das' | 'ate', rotulo: string, dica?: string) => (
    <Campo id={`${base}-${campo}`} rotulo={rotulo} dica={dica} erro={erros[campo]}>
      <Input id={`${base}-${campo}`} type="time" className="max-w-36" value={f[campo]} onChange={(e) => setF({ ...f, [campo]: e.target.value })} {...ligado(`${base}-${campo}`, { dica, erro: erros[campo] })} />
    </Campo>
  );
  return (
    <Quadro titulo="Anotar uma queda" botao="Anotar" pronto envio={{ ...envio, erro: recadoDoPe(erros, envio.erro) }} voltarPara={NO_ALTO} aoFechar={aoFechar} aoEnviar={guardar}>
      <div ref={caixa} className="space-y-4">
        {vistas.length > 0 && (
          <Campo id={`${base}-qual`} rotulo="Quando a internet caiu" dica="É quando o servidor da loja ficou sem internet. Se foi em outra hora, escolha a última opção.">
            <Select id={`${base}-qual`} data-foco-inicial value={qual} onChange={(e) => setQual(e.target.value)} {...ligado(`${base}-qual`, { dica: 'sim' })}>
              {[...vistas].reverse().map((q) => (
                <option key={q.id} value={q.id}>
                  {`${diaBr(q.dia)}, das ${q.das} às ${q.ate}`}
                </option>
              ))}
              <option value={OUTRA_HORA}>Foi em outra hora</option>
            </Select>
          </Campo>
        )}
        {!vista && (
          <>
            <CampoDoDia id={`${base}-dia`} rotulo="Em que dia caiu" valor={f.dia} aoMudar={(dia) => setF({ ...f, dia })} de={maisDias(d.hoje, -365)} ate={d.hoje} erro={erros.dia} />
            {hora('das', 'Caiu às')}
            {hora('ate', 'Voltou às', viraODia ? 'Voltou no dia seguinte.' : undefined)}
          </>
        )}
      </div>
    </Quadro>
  );
}

export function JanelaTirarQueda({ d, quedaId, aoFechar, aoMudar }: DoContrato & { quedaId: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  const q = useRef(d.quedas.find((x) => x.id === quedaId) ?? null).current;
  if (!q) return null;
  return (
    <Quadro
      titulo="Tirar esta queda?"
      botao="Tirar"
      pronto
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.tirarQueda(d.id, quedaId), feito('Tirada. Ela não entra mais no pedido de desconto.'))}
    >
      <p className="break-words">
        <SemPartir texto={`${diaBr(q.dia)}, das ${q.das} às ${q.ate}.`} /> Ela sai da lista e do pedido de desconto.
      </p>
    </Quadro>
  );
}

export function JanelaEncerrar({ d, aoFechar, aoMudar }: DoContrato) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  return (
    <Quadro
      titulo="Este contrato acabou para a loja?"
      botao="Acabou"
      pronto
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.encerrar(d.id, d.versao), feito('Guardado. Ele não avisa mais, nem entra no caixa.'))}
    >
      <p className="break-words">
        <b>{d.nome}</b> sai da lista, não avisa mais e não entra no caixa dos próximos dias. O papel e a história continuam guardados, e dá para voltar atrás em &quot;Ver os que acabaram&quot;.
      </p>
      <p className={texto2}>Isto só arruma a sua lista. Quem encerra o contrato com a outra parte é você, por escrito.</p>
    </Quadro>
  );
}

export function JanelaVoltar({ d, aoFechar, aoMudar }: DoContrato) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  return (
    <Quadro
      titulo="Este contrato voltou a valer?"
      botao="Voltou a valer"
      pronto
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.voltar(d.id, d.versao), feito('De volta. Os avisos dele contam de novo.'))}
    >
      <p className="break-words">
        <b>{d.nome}</b> volta à lista, aos avisos e ao caixa dos próximos dias, com as datas que tinha.
      </p>
    </Quadro>
  );
}

export function JanelaDesfazerReajuste({ d, aoFechar, aoMudar }: DoContrato) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const feito = useFeito({ aoFechar, aoMudar });
  const p = useRef(d.preencher).current;
  // "Tirar a conta de janeiro de 2027": o nome do botão já diz de que boleto é.
  const nome = useRef(d.gaveta.acoes.find((a) => a.acao === 'desfazer_reajuste')?.nome ?? 'Tirar a conta').current;
  if (!p?.reajusteId) return null;
  const reajusteId = p.reajusteId;
  return (
    <Quadro
      titulo={`${nome}?`}
      botao="Tirar a conta"
      pronto
      envio={envio}
      voltarPara={NO_ALTO}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiContratos.desfazerReajuste(d.id, reajusteId, d.versao), feito('Tirada. Você pode conferir o boleto de novo.'))}
    >
      <p className="break-words">A conta sai daqui, e o valor do aluguel volta a ser o de antes do boleto. O que aconteceu continua escrito na história.</p>
    </Quadro>
  );
}
