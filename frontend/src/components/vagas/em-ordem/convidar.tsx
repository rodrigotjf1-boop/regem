'use client';

import { useEffect, useRef, useState } from 'react';
import { apiVagasEmOrdem } from '@/lib/api-vagas-em-ordem';
import {
  LETRAS_DA_RESPOSTA, LETRAS_DO_CONVITE, LETRAS_DO_RECADO, MAIS_CONVITES_POR_VEZ, conviteMandado, nomeDaVaga, quemFicouDeFora, vaoJunto, type Convidadas, type QuemChamar, type VagaNaTela,
} from '@/lib/vagas-em-ordem';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { Dica, Quadro } from '@/components/marketing/teto/pecas';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { AbrirAConversa, AreaDeTexto, useEnvioDasVagas } from './pecas';

// O CONVITE PARA A ENTREVISTA E A RESPOSTA, com um toque de quem está na tela. O que não sair pelo número da loja fica com a conversa pronta para o
// WhatsApp de quem chamou.

/** O toque no link já conta como mandado: o WhatsApp abre em outra janela, e a tela não vê o que a pessoa fez lá. */
const anotarQueMandou = (conviteId: string) =>
  void apiVagasEmOrdem.mandei(conviteId).catch(() => toast.error('Não consegui anotar que o convite saiu. Abra a ficha e toque de novo.', 8000));

export function ConvidarParaAEntrevista({ vaga, quem, mudar = false, aoFechar, aoFeito, aoReler, aoAbrirHorarios, voltarPara }: {
  vaga: VagaNaTela;
  quem: QuemChamar[];
  /** Para quem já tinha horário: o convite novo solta o de antes. */
  mudar?: boolean;
  aoFechar: () => void;
  aoFeito: () => void;
  aoReler: () => void;
  aoAbrirHorarios: () => void;
  voltarPara: string;
}) {
  const { l, carregar } = useLeitura(() => apiVagasEmOrdem.convite(vaga.id, mudar), 0, 'Não consegui preparar o convite agora.');
  const [marcadas, setMarcadas] = useState<string[]>(() => quem.slice(0, MAIS_CONVITES_POR_VEZ).map((q) => q.id));
  const [mudado, setMudado] = useState<string | null>(null);
  const [feito, setFeito] = useState<Convidadas | null>(null);
  const envio = useEnvioDasVagas({ aoReler });
  // Uma chave só enquanto o diálogo está aberto: a resposta que se perdeu não vira um segundo convite (V149).
  const pedido = useRef(uuid()).current;
  if (feito) return <OsQueFaltaMandar r={feito} aoFechar={aoFeito} voltarPara={voltarPara} />;

  const c = l.tipo === 'ok' ? l.v : null;
  const mensagem = mudado ?? c?.mensagem ?? '';
  const uma = quem.length === 1;
  const pronto = !!c?.livres && marcadas.length > 0 && marcadas.length <= MAIS_CONVITES_POR_VEZ && mensagem.trim().length >= LETRAS_DO_CONVITE;
  const convidar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiVagasEmOrdem.convidar(vaga.id, { pedido, candidatoIds: marcadas, mudar, mensagem: mensagem.trim() }),
      (r) => {
        if (r.convites.some((k) => !k.saiu) || r.fora.length) return setFeito(r);
        toast.success(conviteMandado(r.convites.length, r.avisa), 6000);
        aoFeito();
      },
      { falha: 'Não consegui convidar agora.', semResposta: 'Toque de novo: se o convite já saiu, não vai duas vezes.' },
    );
  };
  return (
    <Quadro
      titulo={mudar ? 'Mudar o horário da entrevista' : 'Convidar para a entrevista'} botao={mudar ? 'Mandar os horários' : 'Convidar'} pronto={pronto} envio={envio} aoFechar={aoFechar}
      aoMandar={convidar} voltarPara={voltarPara}
    >
      <p className="break-words">{uma ? `${quem[0].nome}, para a vaga de ${nomeDaVaga(vaga)}.` : `Para a vaga de ${nomeDaVaga(vaga)}.`}</p>
      {!uma && (
        <div role="group" aria-label="Quem convidar" className="space-y-2">
          {quem.map((q) => (
            <Marca key={q.id} id={`convidar-${q.id}`} marcada={marcadas.includes(q.id)} aoMudar={(v) => setMarcadas((m) => (v ? [...m, q.id] : m.filter((x) => x !== q.id)))}>
              {q.nome}, {q.experiencia.charAt(0).toLowerCase() + q.experiencia.slice(1)}
            </Marca>
          ))}
          {marcadas.length > MAIS_CONVITES_POR_VEZ && <Dica>São até {MAIS_CONVITES_POR_VEZ} pessoas por vez.</Dica>}
        </div>
      )}
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {c && !c.livres && (
        <Faixa tom="aviso" titulo="Nenhum horário livre">
          <span className="block">Sem ele, a pessoa não tem o que escolher.</span>
          <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoAbrirHorarios}>
            Abrir horários
          </Button>
        </Faixa>
      )}
      {c && c.livres > 0 && (
        <>
          <AreaDeTexto id="convite-mensagem" rotulo="A mensagem" valor={mensagem} aoMudar={setMudado} linhas={4} maximo={LETRAS_DO_RECADO} />
          <Dica>
            {vaoJunto(c.livres)} {mudar && 'O horário de antes fica livre assim que você mandar.'}
          </Dica>
        </>
      )}
    </Quadro>
  );
}

/** Os convites que o número da loja não pôde mandar, com a conversa pronta, e quem ficou de fora. */
function OsQueFaltaMandar({ r, aoFechar, voltarPara }: { r: Convidadas; aoFechar: () => void; voltarPara: string }) {
  const falta = r.convites.filter((c) => !c.saiu);
  const sairam = r.convites.length - falta.length;
  return (
    <Dialogo
      titulo={falta.length ? 'Falta mandar do seu WhatsApp' : 'Convites mandados'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>
          Pronto
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        {sairam > 0 && <Faixa tom="ok">{conviteMandado(sairam, r.avisa)}</Faixa>}
        {falta.length > 0 && (
          <>
            <p>A conversa com {falta.length === 1 ? 'esta pessoa' : 'estas pessoas'} não está aberta no número da loja. A mensagem já vai escrita, com o link.</p>
            <ul className="divide-y divide-border">
              {falta.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <b className="min-w-0 break-words">{c.nome}</b>
                  {c.waMe ? <AbrirAConversa waMe={c.waMe} rotulo="Abrir a conversa" aoAbrir={() => anotarQueMandou(c.id)} /> : <span>Abra a ficha para mandar.</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        {r.fora.length > 0 && (
          <Faixa tom="aviso" titulo="Ficou de fora">
            {quemFicouDeFora(r.fora).map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

/** O convite que ficou pronto e ninguém mandou. O link é outro a cada vez que o diálogo abre, e o de antes deixa de valer. */
export function MandarOConvite({ conviteId, nome, aoFechar, aoFeito, voltarPara }: { conviteId: string; nome: string; aoFechar: () => void; aoFeito: () => void; voltarPara: string }) {
  const { l, carregar } = useLeitura(() => apiVagasEmOrdem.linkDoConvite(conviteId), 0, 'Não consegui preparar a mensagem agora.');
  const [abriu, setAbriu] = useState(false);
  return (
    <Dialogo
      titulo="Mandar do seu WhatsApp"
      aoFechar={abriu ? aoFeito : aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={abriu ? aoFeito : aoFechar}>
          {abriu ? 'Pronto' : 'Voltar'}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">A conversa com {nome} não está aberta no número da loja. A mensagem já vai escrita, com o link para escolher o horário.</p>
        {l.tipo === 'lendo' && <SkeletonList rows={1} />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <AbrirAConversa
            waMe={l.v.waMe}
            rotulo="Abrir a conversa"
            aoAbrir={() => {
              setAbriu(true);
              anotarQueMandou(conviteId);
            }}
          />
        )}
      </div>
    </Dialogo>
  );
}

export function Responder({ vagaId, candidatoId, nome, texto, aoFechar, aoFeito, aoReler, voltarPara }: {
  vagaId: string;
  candidatoId: string;
  nome: string;
  /** O recado pronto. */
  texto: string;
  aoFechar: () => void;
  aoFeito: () => void;
  aoReler: () => void;
  voltarPara: string;
}) {
  const [escrito, setEscrito] = useState(texto);
  const [waMe, setWaMe] = useState<string | null | undefined>(undefined);
  const envio = useEnvioDasVagas({ aoReler });
  const pedido = useRef(uuid());
  const mudou = useRef(escrito);
  // Outro texto é outro recado: o toque de antes, que ficou sem resposta, não vale por este.
  useEffect(() => {
    if (mudou.current === escrito) return;
    mudou.current = escrito;
    pedido.current = uuid();
  }, [escrito]);
  const recado = escrito.trim();
  const pronto = recado.length >= LETRAS_DA_RESPOSTA && waMe === undefined;
  const mandar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiVagasEmOrdem.responder(vagaId, { pedido: pedido.current, candidatoId, texto: recado, aMao: false }),
      (r) => {
        if (!r.saiu) return setWaMe(r.waMe);
        toast.success('Mandada.');
        aoFeito();
      },
      { falha: 'Não consegui mandar agora.', semResposta: 'Toque de novo: se ela já saiu, não vai duas vezes.' },
    );
  };
  const mandeiDoMeu = () =>
    void apiVagasEmOrdem
      .responder(vagaId, { pedido: uuid(), candidatoId, texto: recado, aMao: true })
      .then(aoFeito)
      .catch(() => toast.error('Não consegui anotar que você respondeu. Abra a ficha e responda de novo.', 8000));
  return (
    <Quadro titulo="Responder" botao="Mandar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoMandar={mandar} voltarPara={voltarPara} focoNoCampo>
      {waMe === undefined ? (
        <>
          <AreaDeTexto id="resposta-texto" rotulo={`Para ${nome}`} valor={escrito} aoMudar={setEscrito} linhas={5} maximo={LETRAS_DO_RECADO} foco />
          <Dica>Sai com um toque. Não promete a vaga.</Dica>
        </>
      ) : waMe ? (
        <Faixa tom="aviso" titulo="Falta mandar do seu WhatsApp" aoVivo>
          <span className="block">A conversa com {nome} não está aberta no número da loja. A mensagem já vai escrita.</span>
          <span className="mt-2 block">
            <AbrirAConversa waMe={waMe} rotulo="Abrir a conversa" aoAbrir={mandeiDoMeu} />
          </span>
        </Faixa>
      ) : (
        <Faixa tom="critico" titulo="Não deu para mandar" aoVivo>
          A ficha não tem um telefone que dê para usar.
        </Faixa>
      )}
    </Quadro>
  );
}
