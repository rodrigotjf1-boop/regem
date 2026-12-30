'use client';

import { useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  comoChamarCada,
  confereOEnviar,
  diaEscrito,
  emLista,
  LIMITES,
  quandoFoi,
  quantos,
  soOMes,
  type Cobrada,
  type EnvioPrevisto,
  type Mandado,
  type MesDoPresidente,
  type ParteId,
  type PedirAGerencia,
  type Pedida,
  type Pergunta,
  type PessoaNoMandado,
  type Respondida,
  type SituacaoDoContato,
} from '@/lib/pacote-contador';
import { Quadro } from '@/components/conciliacao/quadro';
import { Mudancas } from '@/components/pacote-do-escritorio/mudancas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { AREA_DE_TEXTO, Faixa, Par, Pares } from '../contas/pecas';
import { BlocoDoPin, type PinAberto } from '../contas/pin';
import { useChave, useEnvio, usePinDoPacote } from './envio';
import { VOLTAR_AS_PARTES } from './gaveta-da-parte';
import { OQueFalta } from './quadros';

// AS DECISÕES DO MÊS (PC-3, PC-5, PC-6, PC-9 e PC-10): mandar, mandar a correção, cobrar, outro link, pedir à gerência e responder. O que vai, a quem e o que falta aparecem
// antes; o servidor confere tudo de novo com o que a tela mostrava, e o que mudou no meio volta para a pessoa ver antes de repetir.

/** O que todo diálogo devolve à tela do mês. */
export interface Volta {
  aoFechar: () => void;
  /** Fecha e lê o mês de novo. */
  aoLer: () => void;
  aoMudou: (agora: unknown) => boolean;
}
type OMes = Pick<MesDoPresidente, 'mes' | 'nome'>;

const Dica = ({ id, children }: { id?: string; children: React.ReactNode }) => (
  <p id={id} className={`break-words text-xs ${texto2}`}>
    {children}
  </p>
);

const POR_QUE_FICA_DE_FORA: Record<SituacaoDoContato, string> = {
  esperando: 'ainda não digitou os dois códigos',
  venceu: 'não digitou os códigos a tempo',
  parou: 'errou os códigos 5 vezes',
  conferido: '',
};

/** Tudo o que não vai, ou que ninguém recebe, dito antes de mandar. */
function OQueFicaDeFora({ envio }: { envio: EnvioPrevisto }) {
  return (
    <>
      {envio.falta && (
        <Faixa tom="aviso" titulo={envio.falta.titulo}>
          <OQueFalta lista={envio.falta.lista} />
        </Faixa>
      )}
      {envio.esperando.length > 0 && (
        <Faixa tom="aviso" titulo="Fica de fora deste envio">
          {envio.esperando.map((p) => (
            <p key={p.id}>
              {p.nome} {POR_QUE_FICA_DE_FORA[p.situacao]}.
            </p>
          ))}
        </Faixa>
      )}
      {envio.semQuemReceba.length > 0 && (
        <Faixa tom="aviso" titulo="Ninguém recebe">
          {emLista(envio.semQuemReceba.map((x) => x.nome))}. Escolha quem cuida disso em Ajustes, e mande depois.
        </Faixa>
      )}
      {envio.naoLigadas.length > 0 && <Dica>Ainda não vai pelo Regem: {emLista(envio.naoLigadas.map((x) => x.nome.toLowerCase()))}.</Dica>}
      {envio.dica && <Dica>{envio.dica}</Dica>}
    </>
  );
}

export function Mandar({ mes, envio, aoFechar, aoLer, aoMudou }: { mes: OMes; envio: EnvioPrevisto } & Volta) {
  const p = usePinDoPacote(!envio.digite);
  const e = useEnvio<Mandado>({ p, aoFeito: aoLer, aoMudou, aoReler: aoLer });
  const chave = useChave();
  const [escrito, setEscrito] = useState('');
  const hoje = hojeNaLoja();
  const pronto = (!envio.digite || confereOEnviar(escrito, envio.digite)) && p.completo && !p.travado && !envio.impede;
  const enviar = () => {
    if (pronto) void e.mandar(() => apiPacote.mandar(mes.mes, { chave, versao: envio.versao, pin: p.pin, ...(envio.digite ? { confirmacao: escrito } : {}) }));
  };
  return (
    <Quadro titulo={`Mandar ${soOMes(mes.nome)} à contabilidade?`} botao="Mandar" pronto={pronto} envio={e} p={p} voltarPara={VOLTAR_AS_PARTES} aoFechar={aoFechar} aoEnviar={enviar}>
      {envio.impede && (
        <Faixa tom="aviso" titulo="Ainda não dá para mandar">
          {envio.impede.frase}
        </Faixa>
      )}
      <Pares>
        {envio.pessoas.map((q) => (
          <Par key={q.id} rotulo={q.nome}>
            {q.frase}
            {q.conferidoEm && <span className={`block text-xs ${texto2}`}>Contato conferido em {diaEscrito(hojeNaLoja(new Date(q.conferidoEm)), hoje)}</span>}
          </Par>
        ))}
        <Par rotulo="O link vale até">{envio.valeAte.escrito}</Par>
      </Pares>
      <OQueFicaDeFora envio={envio} />
      {envio.digite && (
        <div className="space-y-1">
          <Label htmlFor="pacote-enviar">Para mandar, digite &quot;{envio.digite}&quot;</Label>
          <Input id="pacote-enviar" data-foco-inicial value={escrito} onChange={(x) => setEscrito(x.target.value)} maxLength={40} autoComplete="off" autoCapitalize="none" aria-describedby="pacote-enviar-dica" />
          <Dica id="pacote-enviar-dica">Só neste primeiro envio: são {quantos(envio.quantas, 'parte', 'partes')}. Os próximos pedem só o PIN.</Dica>
        </div>
      )}
      <BlocoDoPin p={p} id="pacote-pin" oQue="Mandar o pacote" aoConfirmar={enviar} />
    </Quadro>
  );
}

export function MandarCorrecao({ mes, correcao, mudou, aoFechar, aoLer, aoMudou }: { mes: OMes; correcao: NonNullable<MesDoPresidente['correcao']>; mudou: MesDoPresidente['mudou'] } & Volta) {
  const p = usePinDoPacote(true);
  const e = useEnvio<Mandado>({ p, aoFeito: aoLer, aoMudou, aoReler: aoLer });
  const chave = useChave();
  const { para, versao } = correcao;
  const chamar = comoChamarCada(para);
  const pronto = para.length > 0 && p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void e.mandar(() => apiPacote.corrigir(mes.mes, { chave, versao, pin: p.pin }));
  };
  return (
    <Quadro
      titulo={para.length ? `Mandar a correção a ${emLista(para.map((q) => chamar(q.id)))}?` : 'Mandar a correção?'}
      botao="Mandar a correção"
      pronto={pronto}
      envio={e}
      p={p}
      voltarPara={VOLTAR_AS_PARTES}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <Mudancas linhas={mudou} />
      <p className="break-words">
        {mudou.length === 1 ? 'Vai só essa linha.' : `Vão só essas ${mudou.length} linhas.`} O pacote de {soOMes(mes.nome)} continua o mesmo.
      </p>
      {para.map(
        (q) =>
          q.novas && (
            <Dica key={q.id}>
              {chamar(q.id)} ainda não tinha recebido {q.novas}: vai junto, inteiro.
            </Dica>
          ),
      )}
      {!para.length && (
        <Faixa tom="aviso" titulo="Falta alguém para receber">
          Ninguém do escritório cuida do que mudou. Escolha quem recebe em Ajustes.
        </Faixa>
      )}
      <BlocoDoPin p={p} id="pacote-pin" oQue="Mandar a correção" aoConfirmar={enviar} />
    </Quadro>
  );
}

export function Cobrar({ mes, pessoa, cobrar, nome, aoFechar, aoLer }: { mes: OMes; pessoa: PessoaNoMandado; cobrar: NonNullable<PessoaNoMandado['cobrar']>; nome: string } & Volta) {
  const e = useEnvio<Cobrada>({ aoFeito: aoLer, aoReler: aoLer });
  const chave = useChave();
  const [texto, setTexto] = useState(cobrar.texto);
  const { abriu } = pessoa;
  return (
    <Quadro
      titulo={`Cobrar ${nome}?`}
      botao="Cobrar"
      pronto={cobrar.pode && !!texto.trim()}
      envio={e}
      voltarPara={VOLTAR_AS_PARTES}
      aoFechar={aoFechar}
      aoEnviar={() => void e.mandar(() => apiPacote.cobrar(mes.mes, { chave, pessoaId: pessoa.id, texto: texto.trim() }))}
    >
      <Pares>
        <Par rotulo="Abriu">{abriu ? `${quantos(abriu.vezes, 'vez', 'vezes')}${abriu.vezes > 1 ? ', a última' : ''} em ${quandoFoi(abriu.em, hojeNaLoja())}` : 'Ainda não'}</Par>
        <Par rotulo="O link">{pessoa.link.frase}</Par>
      </Pares>
      <div className="space-y-1">
        <Label htmlFor="pacote-cobranca">A mensagem</Label>
        <textarea id="pacote-cobranca" rows={5} maxLength={LIMITES.cobranca} value={texto} onChange={(x) => setTexto(x.target.value)} aria-describedby="pacote-cobranca-dica" className={AREA_DE_TEXTO} />
        <Dica id="pacote-cobranca-dica">Vai por e-mail. Já faz parte do envio que você aprovou.</Dica>
      </div>
    </Quadro>
  );
}

interface DoLink extends Volta {
  mes: OMes;
  pessoa: { id: string; nome: string };
  /** O que a pessoa vai poder abrir, como a tela mostra e como a porta espera. */
  partes: ParteId[];
  frase: string;
  /** Quem foi conferido depois do envio: é o primeiro link dela. */
  primeiro: boolean;
}
function OutroLink({ mes, pessoa, partes, frase, primeiro, aoFechar, aoLer, aoMudou, p }: DoLink & { p?: PinAberto }) {
  const e = useEnvio<Mandado>({ p, aoFeito: aoLer, aoMudou, aoReler: aoLer });
  const chave = useChave();
  const pronto = !p || (p.completo && !p.travado);
  const enviar = () => {
    if (pronto) void e.mandar(() => apiPacote.outroLink(mes.mes, { chave, pessoaId: pessoa.id, partes, ...(p ? { pin: p.pin } : {}) }));
  };
  return (
    <Quadro
      titulo={primeiro ? `Mandar ${soOMes(mes.nome)} a ${pessoa.nome}?` : `Mandar outro link a ${pessoa.nome}?`}
      botao={primeiro ? 'Mandar' : 'Mandar outro link'}
      pronto={pronto}
      envio={e}
      p={p}
      voltarPara={VOLTAR_AS_PARTES}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <Pares>
        <Par rotulo="O que abre">{frase}</Par>
        <Par rotulo="Como chega">O link pelo e-mail, e o código pelo WhatsApp</Par>
      </Pares>
      {!primeiro && <p className="break-words">O link de antes para de abrir assim que o novo sai.{p ? ' Vai parte que esta pessoa ainda não tinha recebido: por isso o PIN.' : ''}</p>}
      {p && <BlocoDoPin p={p} id="pacote-pin" oQue={primeiro ? 'Mandar o pacote' : 'Mandar outro link'} aoConfirmar={enviar} />}
    </Quadro>
  );
}
function OutroLinkComPin(props: DoLink) {
  return <OutroLink {...props} p={usePinDoPacote(true)} />;
}
export function MandarLink({ pedePin, ...props }: DoLink & { pedePin: boolean }) {
  return pedePin ? <OutroLinkComPin {...props} /> : <OutroLink {...props} />;
}

export function Pedir({ mes, pedir, aoFechar, aoLer }: { mes: OMes; pedir: PedirAGerencia } & Volta) {
  const e = useEnvio<Pedida>({ aoFeito: aoLer, aoReler: aoLer });
  const chave = useChave();
  const hoje = hojeNaLoja();
  return (
    <Quadro
      titulo="Pedir à gerência o que falta?"
      botao="Pedir"
      pronto
      envio={e}
      voltarPara={VOLTAR_AS_PARTES}
      aoFechar={aoFechar}
      aoEnviar={() => void e.mandar(() => apiPacote.pedir(mes.mes, { chave }))}
    >
      {pedir.para.map((loja) => (
        <div key={loja.lojaId} className="min-w-0 space-y-1">
          <p className="break-words">
            <b className="font-semibold">{emLista(loja.gerentes.map((g) => g.nome))}</b>, {loja.loja}
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            {loja.itens.map((x) => (
              <li key={x} className="break-words">
                {x}.
              </li>
            ))}
          </ul>
          {loja.pedidoEm && <Dica>Já pedido em {quandoFoi(loja.pedidoEm, hoje)}.</Dica>}
        </div>
      ))}
      {pedir.comVoce && <Dica>{pedir.comVoce}</Dica>}
      <Dica>A lista fica na tela do pacote de cada gerente. Quem ligou o WhatsApp ao Mister recebe também lá, se o aviso estiver ligado.</Dica>
    </Quadro>
  );
}

export function Responder({ mes, pergunta, nome, aoFechar, aoLer }: { mes: OMes; pergunta: Pergunta; nome: string } & Volta) {
  const e = useEnvio<Respondida>({ aoFeito: aoLer, aoReler: aoLer });
  const [texto, setTexto] = useState('');
  return (
    <Quadro
      titulo={`Responder a ${nome}`}
      botao="Responder"
      pronto={!!texto.trim()}
      envio={e}
      voltarPara={VOLTAR_AS_PARTES}
      aoFechar={aoFechar}
      aoEnviar={() => void e.mandar(() => apiPacote.responder(mes.mes, pergunta.id, { versao: pergunta.versao, texto: texto.trim() }))}
    >
      <div className="min-w-0 space-y-1">
        <Dica>
          {pergunta.nome}, em {quandoFoi(pergunta.em, hojeNaLoja())}
        </Dica>
        <blockquote className="whitespace-pre-line break-words border-l-2 border-border pl-3">{pergunta.texto}</blockquote>
      </div>
      <div className="space-y-1">
        <Label htmlFor="pacote-resposta">A sua resposta</Label>
        <textarea id="pacote-resposta" data-foco-inicial rows={4} maxLength={LIMITES.resposta} value={texto} onChange={(x) => setTexto(x.target.value)} aria-describedby="pacote-resposta-dica" className={AREA_DE_TEXTO} />
        <Dica id="pacote-resposta-dica">Aparece na página de {nome}. Não vai por e-mail.</Dica>
      </div>
    </Quadro>
  );
}
