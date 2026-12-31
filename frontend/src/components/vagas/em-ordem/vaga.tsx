'use client';

import { useState } from 'react';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';
import { emReais } from '@/lib/conciliacao';
import { escreveu } from '@/lib/lucro-do-prato';
import {
  ehAUltima, faltaNoHorario, funcoesDaLoja, nomeDaVaga, pessoas, type AvisoAoBanco, type FuncaoParaAbrir, type Lugar, type TelaDasVagas, type TextosDaVaga, type VagaNaTela,
} from '@/lib/vagas-em-ordem';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { EscrevaAFrase } from '@/components/lucro/dialogo-de-precos';
import { Valor } from '@/components/lucro/pecas';
import { Dica, Quadro } from '@/components/marketing/teto/pecas';
import { Button } from '@/components/ui/button';
import { FiltroSelect } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { AreaDeTexto, DiasEHoras, useEnvioDasVagas, type HorarioNoFormulario } from './pecas';

// O QUE SE FAZ COM A VAGA: abrir, mudar os dias e o horário, fechar, copiar o texto de cada lugar e avisar o banco de talentos.

type DoDialogo = { aoFechar: () => void; aoFeito: () => void; aoReler: () => void; voltarPara: string };

export function AbrirVaga({ t, inicial, aoVerAPagina, ...d }: { t: TelaDasVagas; inicial: { lojaId: string; funcao: string } | null; aoVerAPagina: () => void } & DoDialogo) {
  const comPagina = t.lojas.filter((l) => l.temPagina);
  const [lojaId, setLojaId] = useState(inicial?.lojaId ?? (comPagina.length === 1 ? comPagina[0].id : ''));
  const [funcao, setFuncao] = useState(inicial?.funcao ?? '');
  const [v, setV] = useState<HorarioNoFormulario>({ dias: [], entrada: '', saida: '' });
  const envio = useEnvioDasVagas(d);
  // As que já estão na página sem os dias e o horário também se abrem daqui.
  const funcoes: FuncaoParaAbrir[] = [...t.semHorario.filter((s) => s.lojaId === lojaId), ...funcoesDaLoja(t, lojaId)];
  const falta = faltaNoHorario(v);
  const abrir = () => {
    if (!lojaId || !funcao || falta) return;
    void envio.mandar(
      () => apiVagasEmOrdem.abrirVaga({ lojaId, funcao, ...v }),
      () => {
        toast.success('Vaga aberta. Ela já está na sua Página de vagas.', 6000);
        d.aoFeito();
      },
      { falha: 'Não consegui abrir a vaga agora.', semResposta: 'Toque de novo: a mesma vaga não abre duas vezes.' },
    );
  };
  if (!comPagina.length)
    return (
      <Quadro titulo="Abrir uma vaga" botao="Montar a página" pronto envio={envio} aoFechar={d.aoFechar} aoMandar={aoVerAPagina} voltarPara={d.voltarPara}>
        <p>A loja ainda não tem a Página de vagas. É por ela que as fichas chegam: escreva as funções e ligue a página antes.</p>
      </Quadro>
    );
  return (
    <Quadro titulo="Abrir uma vaga" botao="Abrir" pronto={!!lojaId && !!funcao && !falta} envio={envio} aoFechar={d.aoFechar} aoMandar={abrir} voltarPara={d.voltarPara}>
      {comPagina.length > 1 && (
        <FiltroSelect
          id="vaga-loja" rotulo="A loja" todos="Escolha" opcoes={comPagina.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={lojaId}
          aoMudar={(x) => {
            setLojaId(x);
            setFuncao('');
          }}
        />
      )}
      {lojaId && (
        <>
          <FiltroSelect id="vaga-funcao" rotulo="A função" todos="Escolha" opcoes={funcoes.map((f) => ({ v: f.funcao, rotulo: f.nome }))} valor={funcao} aoMudar={setFuncao} />
          <p className="break-words text-sm">
            Não está na lista?{' '}
            <button type="button" className="font-semibold underline underline-offset-2" onClick={aoVerAPagina}>
              Inclua na Página de vagas
            </button>
            .
          </p>
        </>
      )}
      <DiasEHoras id="vaga" v={v} aoMudar={setV} />
      <Dica>A ordem das fichas sai destes dias e deste horário.</Dica>
    </Quadro>
  );
}

export function MudarVaga({ vaga, ...d }: { vaga: VagaNaTela } & DoDialogo) {
  const [v, setV] = useState<HorarioNoFormulario>({ dias: [...vaga.dias], entrada: vaga.entrada, saida: vaga.saida });
  const envio = useEnvioDasVagas(d);
  const falta = faltaNoHorario(v);
  const mudou = v.entrada !== vaga.entrada || v.saida !== vaga.saida || v.dias.join() !== vaga.dias.join();
  const mudar = () => {
    if (falta || !mudou) return;
    void envio.mandar(
      () => apiVagasEmOrdem.mudarVaga(vaga.id, vaga.versao, v),
      () => {
        toast.success('Mudada. A ordem das fichas já é a do horário novo.', 6000);
        d.aoFeito();
      },
      { falha: 'Não consegui mudar a vaga agora.', semResposta: 'Feche e abra de novo para ver se ficou.' },
    );
  };
  return (
    <Quadro titulo="Mudar a vaga" botao="Mudar" pronto={!falta && mudou} envio={envio} aoFechar={d.aoFechar} aoMandar={mudar} voltarPara={d.voltarPara}>
      <p className="break-words">{nomeDaVaga(vaga)}.</p>
      <DiasEHoras id="vaga" v={v} aoMudar={setV} />
      {falta && <Dica>{falta}</Dica>}
      <Dica>Quem já tem entrevista continua com o horário dela.</Dica>
    </Quadro>
  );
}

export function FecharVaga({ t, vaga, ...d }: { t: TelaDasVagas; vaga: VagaNaTela } & DoDialogo) {
  const envio = useEnvioDasVagas(d);
  const fechar = () =>
    void envio.mandar(
      () => apiVagasEmOrdem.fecharVaga(vaga.id, vaga.versao),
      () => {
        toast.success('Vaga fechada.');
        d.aoFeito();
      },
      { falha: 'Não consegui fechar a vaga agora.', semResposta: 'Feche e abra de novo para ver se ela saiu.' },
    );
  return (
    <Quadro titulo="Fechar a vaga" botao="Fechar a vaga" pronto envio={envio} aoFechar={d.aoFechar} aoMandar={fechar} voltarPara={d.voltarPara}>
      <p className="break-words">{nomeDaVaga(vaga)}.</p>
      <Dica>Ela sai da Página de vagas, e o convite que ninguém respondeu deixa de valer. As fichas ficam guardadas em Candidatos, e quem tem entrevista marcada continua marcado.</Dica>
      {ehAUltima(t, vaga) && vaga.pagina.noAr && (
        <Faixa tom="aviso" titulo="É a última vaga da loja">
          A Página de vagas sai do ar até você abrir outra.
        </Faixa>
      )}
    </Quadro>
  );
}

/** O texto de um lugar, para copiar. O que a pessoa muda passa pela regra da lei antes de poder ser copiado, e fica guardado para os outros lugares. */
export function OTextoDaVaga({ vaga, lugar, ...d }: { vaga: VagaNaTela; lugar: { codigo: Lugar; nome: string } } & DoDialogo) {
  const { l, carregar } = useLeitura(() => apiVagasEmOrdem.textos(vaga.id), 0, 'Não consegui ler o texto da vaga agora.');
  if (l.tipo === 'ok') return <EditarECopiar key={l.v.versao} vaga={vaga} lugar={lugar} t={l.v} aoGuardado={carregar} {...d} />;
  return <LendoOTexto titulo={`O texto para ${lugar.nome}`} erro={l.tipo === 'erro' ? l.msg : null} tentar={carregar} {...d} />;
}

function LendoOTexto({ titulo, erro, tentar, ...d }: { titulo: string; erro: string | null; tentar: () => void } & DoDialogo) {
  const envio = useEnvioDasVagas(d);
  return (
    <Quadro titulo={titulo} botao="Copiar" pronto={false} envio={envio} aoFechar={d.aoFechar} aoMandar={() => undefined} voltarPara={d.voltarPara}>
      {erro ? <Falhou msg={erro} tentar={tentar} /> : <SkeletonList rows={3} />}
    </Quadro>
  );
}

function EditarECopiar({ vaga, lugar, t, aoGuardado, ...d }: { vaga: VagaNaTela; lugar: { codigo: Lugar; nome: string }; t: TextosDaVaga; aoGuardado: () => void } & DoDialogo) {
  const [texto, setTexto] = useState(t.texto);
  const envio = useEnvioDasVagas({
    aoReler: d.aoReler,
    explicar: (e) => {
      const trechos = (Array.isArray(e.details) ? e.details : []).map((a: { trecho?: unknown }) => a?.trecho).filter((x): x is string => typeof x === 'string' && !!x);
      return trechos.length ? `Tire do texto: ${trechos.map((x) => `"${x}"`).join(', ')}.` : null;
    },
  });
  const doLugar = t.lugares.find((x) => x.codigo === lugar.codigo);
  const mudou = texto.trim() !== t.texto.trim();
  const guardar = () =>
    void envio.mandar(
      () => apiVagasEmOrdem.guardarTexto(vaga.id, t.versao, texto.trim()),
      () => {
        toast.success('Guardado. Agora é só copiar.');
        aoGuardado();
      },
      { falha: 'Não consegui guardar o texto agora.', semResposta: 'Feche e abra de novo para ver se ficou.' },
    );
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(doLugar?.texto ?? t.texto);
      toast.success('Copiado. Agora cole no site.');
      d.aoFechar();
    } catch {
      toast.error('Não deu para copiar daqui. Selecione o texto e copie pelo menu do aparelho.', 8000);
    }
  };
  return (
    <Quadro
      titulo={`O texto para ${lugar.nome}`} botao={mudou ? 'Guardar o texto' : 'Copiar'} pronto={!!texto.trim() || mudou} envio={envio} aoFechar={d.aoFechar} aoMandar={mudou ? guardar : () => void copiar()}
      voltarPara={d.voltarPara}
    >
      <AreaDeTexto id="vaga-texto" rotulo="Pode mudar antes de copiar" valor={texto} aoMudar={setTexto} linhas={7} maximo={t.letras} />
      {texto.trim() !== t.pronto.trim() && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setTexto(t.pronto)}>
          Voltar ao texto pronto
        </Button>
      )}
      <Dica>Sem sexo, idade ou &quot;boa aparência&quot;: a lei proíbe.</Dica>
      {doLugar?.link ? (
        <Dica>No fim vai o link da sua Página de vagas, com a marca de {lugar.nome}. É por ele que eu sei de onde a ficha veio.</Dica>
      ) : (
        <Faixa tom="aviso" titulo="A Página de vagas está desligada">
          O texto vai sem o link, e as fichas não têm por onde chegar.
        </Faixa>
      )}
    </Quadro>
  );
}

/** Avisar o banco de talentos custa: só o presidente, com "enviar", o número de pessoas e o PIN. */
export function AvisarOBanco({ vaga, aoVerALista, ...d }: { vaga: VagaNaTela; /** Sem o número de marketing, avisa-se um por um. */ aoVerALista: () => void } & DoDialogo) {
  const [aviso, setAviso] = useState<AvisoAoBanco | null>(null);
  const [dita, setDita] = useState('');
  const p = usePin(async () => {
    const a = await apiVagasEmOrdem.banco(vaga.id);
    setAviso(a);
    return a.pin;
  });
  const envio = useEnvioDasVagas({ p, aoReler: d.aoReler });
  const naoSai = !!aviso && (!!aviso.motivo || !aviso.pessoas);
  const naoCabe = !!aviso && aviso.livreCentavos !== null && aviso.custoCentavos > aviso.livreCentavos;
  const pronto = !!aviso && !naoSai && !naoCabe && escreveu(dita, aviso.frase) && p.completo && !p.travado;
  const mandar = () => {
    if (!pronto || !aviso) return;
    void envio.mandar(
      () => apiVagasEmOrdem.avisarOBanco(vaga.id, { pessoas: aviso.pessoas, frase: aviso.frase, pin: p.pin }),
      ({ entraram }) => {
        toast.success(`Mandada para ${pessoas(entraram)}. Sai aos poucos, pelo número de marketing.`, 6000);
        d.aoFeito();
      },
      { falha: 'Não consegui mandar agora.', semResposta: 'Digite o PIN e toque de novo: ninguém recebe duas vezes.' },
    );
  };
  return (
    <Quadro titulo="Avisar o banco de talentos" botao="Mandar" pronto={pronto} envio={envio} p={p} aoFechar={d.aoFechar} aoMandar={mandar} voltarPara={d.voltarPara}>
      <p className="break-words">{nomeDaVaga(vaga)}.</p>
      {aviso && (
        <Pares>
          <Par rotulo="Para">{aviso.pessoas ? `${pessoas(aviso.pessoas)} que ${aviso.pessoas === 1 ? 'aceitou' : 'aceitaram'} receber` : 'Ninguém agora'}</Par>
          {aviso.naFila > 0 && <Par rotulo="Já estão na fila">{pessoas(aviso.naFila)}</Par>}
          <Par rotulo="Custa">{aviso.custoCentavos ? <Valor>{emReais(aviso.custoCentavos)}</Valor> : 'Nada'}</Par>
          {aviso.livreCentavos !== null && (
            <Par rotulo="Ainda cabe no teto">
              <Valor>{emReais(aviso.livreCentavos)}</Valor>
            </Par>
          )}
        </Pares>
      )}
      <Dica>A Meta cobra como marketing. Quem foi avisado há menos de 30 dias fica de fora.</Dica>
      {aviso?.motivo ? (
        <Faixa tom="aviso" titulo="Não dá para mandar todas de uma vez agora">
          <span className="block">{aviso.motivo}</span>
          <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoVerALista}>
            Ver a lista
          </Button>
        </Faixa>
      ) : naoCabe ? (
        <Faixa tom="aviso" titulo="Não cabe no teto deste mês">
          O teto muda em Delivery › Marketing › Propostas.
        </Faixa>
      ) : (
        !naoSai && (
          <>
            {aviso && <EscrevaAFrase id="banco-frase" para="mandar" frase={aviso.frase} dita={dita} aoMudar={setDita} />}
            <BlocoDoPin p={p} id="banco-pin" oQue="Avisar o banco de talentos" aoConfirmar={mandar} />
          </>
        )
      )}
    </Quadro>
  );
}
