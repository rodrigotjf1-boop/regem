'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { hora, type CasoDaFila } from '@/lib/atendimento';
import { perguntaAntes } from '@/lib/treino-do-atendente';
import { useCopiloto } from '@/components/atendimento/botao-copiloto';
import { AreaDasMensagens, type AreaDasMensagensRef } from './limpo/area-das-mensagens';
import { Bolha } from './limpo/bolha';
import { Escrever } from './limpo/escrever';
import { LinhaDaConversa } from './limpo/linha-da-conversa';
import { MolduraDaConversa } from './limpo/moldura-da-conversa';
import { SemEscrever } from './limpo/sem-escrever';
import { SeparadorDoDia, diaQueComeca } from './limpo/separador-do-dia';
import type { ConversaNaTela } from './limpo/tipos';
import { useCorrigir } from './limpo/use-corrigir';
import { useTextoDaConversa } from './limpo/use-texto-da-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA DO MESSENGER DENTRO DO CASO (mig 386 — protótipo `mockups/regem-central-atendimento.html` v17, bloco
// "Messenger com …"; na tela limpa, `mockups/regem-atendimento-limpo.html`). O espelho da conversa do Direct: as mensagens do
// cliente, as da loja (a equipe pelo Regem e quem respondeu pela caixa de entrada da página no Facebook) e a resposta, que sai
// pela página — dentro da janela da Meta (24 h depois da última mensagem do cliente). "Corrigir" nas falas do robô (gerente e
// presidente). Relê a cada 5 s; "não li" aparece diferente de "vazio" (V37); só a leitura mais nova vale (V64). No servidor da
// loja o servidor busca na nuvem.

type Mensagem = {
  id: string;
  direcao: 'entrada' | 'saida';
  autor: 'cliente' | 'equipe' | 'loja' | 'robo';
  tipo: string;
  texto: string | null;
  midiaUrl: string | null;
  estado: string;
  erro: string | null;
  criadoEm: string;
  autorNome: string | null;
};
type Conversa = {
  mensagens: Mensagem[];
  perfil: { nome: string | null } | null;
  pagina: string | null;
  conectada: boolean;
  janela: { aberta: boolean; ate: string | null };
};

/** Até 2.000 caracteres por mensagem (regra do Messenger) — a mesma conta do servidor. */
const MAX = 2000;
const DESCRICAO: Record<string, string> = {
  imagem: '[foto]',
  audio: '[áudio]',
  video: '[vídeo]',
  arquivo: '[arquivo]',
  outro: '[mensagem que o Messenger não mostra aqui]',
};

/** Pontos de partida para quem atende — vão para o campo; a pessoa ajusta e envia. */
const PRONTAS = ['Oi! Aqui é da equipe da loja. Como posso ajudar?', 'Nosso cardápio está no link da página. Pode pedir por lá!', 'Vou confirmar e já te respondo por aqui.'];

function quemDaLoja(m: Mensagem): string {
  if (m.autor === 'loja') return 'loja · pela página no Facebook';
  if (m.autor === 'robo') return 'atendente virtual';
  return m.autorNome ?? 'equipe';
}

function dataHora(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function ConversaDoMessenger({
  caso: c,
  aberto,
  podeResponder,
  cheia,
  textoGuardado,
  aoMudarTexto,
  antesDeEnviar,
  aoEncaminhar,
}: { caso: CasoDaFila; aberto: boolean; podeResponder: boolean } & ConversaNaTela) {
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const corrigir = useCorrigir();
  const escrita = useTextoDaConversa({ textoGuardado, aoMudarTexto });
  const area = useRef<AreaDasMensagensRef>(null);
  const atual = useRef(c.id);
  const ultimaLeitura = useRef(0);

  const ler = useCallback(async (id: string) => {
    const n = ++ultimaLeitura.current;
    try {
      const r = (await api.atendimentoMessenger(id)) as Conversa;
      if (atual.current !== id || n !== ultimaLeitura.current) return;
      setConversa(r);
      setErro('');
    } catch (e: any) {
      if (atual.current === id && n === ultimaLeitura.current) setErro(e?.message || 'não foi possível ler o Messenger agora');
    }
  }, []);

  useEffect(() => {
    atual.current = c.id;
    setConversa(null);
    setErro('');
    setAviso('');
    void ler(c.id);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler(c.id); // a aba escondida não lê (ERR-514)
    }, 5000);
    return () => clearInterval(t);
  }, [c.id, ler]);

  async function enviar() {
    const t = escrita.texto.trim();
    if (!t || enviando) return;
    if (t.length > MAX) return setAviso(`Mensagem longa demais para o Messenger (até ${MAX} caracteres).`);
    setAviso('');
    setEnviando(true);
    try {
      if (antesDeEnviar && !(await antesDeEnviar())) return;
      await api.atendimentoResponderMessenger(c.id, t);
      escrita.saiu(t);
      toast.success('Enviada no Messenger da página.');
      area.current?.irAoFim();
      await ler(c.id);
    } catch (e: any) {
      setAviso(e?.code === 'FORA_DA_JANELA' ? 'Passaram 24 h da última mensagem do cliente: o Messenger não deixa responder agora.' : e?.message || 'Não foi possível enviar agora.');
    } finally {
      setEnviando(false);
    }
  }

  const mensagens = conversa?.mensagens ?? [];
  const copiloto = useCopiloto({
    casoId: c.id,
    mensagens: mensagens.map((m) => ({
      de: m.autor === 'cliente' ? ('cliente' as const) : m.autor === 'robo' ? ('robo' as const) : ('loja' as const),
      texto: m.texto || DESCRICAO[m.tipo] || '',
    })),
    prontas: PRONTAS,
    aoSugerir: (t) => {
      setAviso('');
      escrita.trocar(t);
    },
  });

  const nome = conversa?.perfil?.nome || c.detalhe?.messenger?.nome || c.cliente || 'o cliente';
  const janelaAberta = !!conversa?.janela.aberta;
  const podeEscrever = aberto && podeResponder && !!conversa?.conectada && janelaAberta;

  const naoLi = erro && conversa && (
    <LinhaDaConversa tom="erro" role="alert">
      Não consegui ler o Messenger agora ({erro}). Mostrando a última leitura; tentando de novo em instantes.
    </LinhaDaConversa>
  );
  const desconectada = aberto && conversa && !conversa.conectada && (
    <LinhaDaConversa tom="atencao">
      A página do Facebook não está conectada: para responder, conecte em Delivery › Configurações › Atendimento, grupo &quot;Messenger do Facebook&quot;, ou responda pela caixa de
      entrada da página.
    </LinhaDaConversa>
  );
  const quemResponde = aberto && conversa?.conectada && janelaAberta && !podeResponder && (
    <LinhaDaConversa>Quem responde no Messenger é a gerência ou a supervisão.</LinhaDaConversa>
  );
  const daJanela = aberto && conversa && (
    <LinhaDaConversa id={`fb-janela-${c.id}`} tom={janelaAberta ? 'nota' : 'atencao'}>
      {janelaAberta
        ? `⏱️ Pode responder até ${dataHora(conversa.janela.ate)}`
        : 'Passaram 24 h da última mensagem do cliente: o Messenger não deixa a loja responder agora. Quando ele escrever de novo, a conversa abre.'}
    </LinhaDaConversa>
  );
  const linhas = (
    <>
      {naoLi}
      {desconectada}
      {quemResponde}
      {daJanela}
    </>
  );

  return (
    <MolduraDaConversa cheia={cheia} id={`fb-${c.id}`} nome={`Messenger com ${nome}`} aoLado={conversa?.pagina && `pela página ${conversa.pagina}`}>
      <AreaDasMensagens
        ref={area}
        cheia={cheia}
        rotulo="Mensagens do Messenger"
        ultima={mensagens.at(-1)?.id}
        nota={
          <>
            <p>O Facebook não manda telefone: sem pedido ligado.</p>
            {conversa && (
              <p className="break-words">
                {cheia && conversa.pagina ? `Pela página ${conversa.pagina}. ` : ''}A resposta vai até 24 h depois da última mensagem do cliente (regra da Meta) e também aparece na caixa de
                entrada da página no Facebook.
              </p>
            )}
          </>
        }
      >
        {conversa === null ? (
          <p role={erro ? 'alert' : undefined} className="break-words py-6 text-center text-sm text-secondary-foreground">
            {erro ? `Não consegui ler o Messenger agora (${erro}). Tentando de novo em instantes.` : 'Carregando o Messenger…'}
          </p>
        ) : mensagens.length === 0 ? (
          <p className="py-6 text-center text-sm text-secondary-foreground">Ainda não há mensagens desta conversa.</p>
        ) : (
          mensagens.map((m, i) => {
            const daLoja = m.direcao === 'saida';
            const dia = diaQueComeca(m.criadoEm, mensagens[i - 1]?.criadoEm);
            const falhou = daLoja && m.estado === 'falhou';
            return (
              <div key={m.id} className="space-y-3">
                {dia && <SeparadorDoDia rotulo={dia} />}
                <Bolha
                  daLoja={daLoja}
                  quem={daLoja ? quemDaLoja(m) : null}
                  hora={hora(m.criadoEm)}
                  falhou={falhou}
                  situacao={falhou ? `✕ não saiu${m.erro ? `: ${m.erro}` : ''}` : daLoja && m.estado === 'enviada' ? '✓ enviada' : null}
                  doRobo={m.autor === 'robo'}
                  acao={m.autor === 'robo' && corrigir.naBolha(m.id, m.texto, () => perguntaAntes(mensagens.map((x) => ({ autor: x.autor, texto: x.texto ?? '' })), i))}
                  aoEncaminhar={!daLoja && aoEncaminhar && m.texto?.trim() ? () => aoEncaminhar(m.texto!.trim()) : undefined}
                >
                  <span className="whitespace-pre-wrap break-words">{m.texto || DESCRICAO[m.tipo] || ''}</span>
                  {m.midiaUrl && (
                    <a href={m.midiaUrl} target="_blank" rel="noopener noreferrer" className="ml-1 font-semibold underline underline-offset-2">
                      abrir
                    </a>
                  )}
                </Bolha>
              </div>
            );
          })
        )}
      </AreaDasMensagens>

      {podeEscrever ? (
        <Escrever
          escrita={escrita}
          aoEnviar={() => void enviar()}
          enviando={enviando}
          rotulo={`Escrever para ${nome} no Messenger`}
          exemplo="Escreva no Messenger"
          enviarPor="Enviar pelo Messenger"
          prontas={PRONTAS}
          copiloto={copiloto}
          limite={{ usado: escrita.texto.length, max: MAX }}
          descritoPor={`fb-janela-${c.id}`}
          linhas={linhas}
          aviso={aviso}
          aoTirarAviso={() => setAviso('')}
        />
      ) : (
        <SemEscrever caso={c} linhas={naoLi || desconectada || quemResponde || daJanela ? linhas : undefined} />
      )}
      {corrigir.dialogo}
    </MolduraDaConversa>
  );
}
