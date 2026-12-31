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

// A CONVERSA DO INSTAGRAM DIRECT DENTRO DO CASO (mig 377 — protótipo `mockups/regem-central-atendimento.html` v7, bloco
// "Direct do Instagram com …"; na tela limpa, `mockups/regem-atendimento-limpo.html`). As mensagens do cliente, as da loja (a
// equipe pelo Regem e quem respondeu no próprio app do Instagram) e a resposta, que sai na hora pela conta da loja — dentro da
// janela do Instagram (24 h depois da última mensagem do cliente). No Instagram a loja pode mandar link e telefone: o canal é
// dela. Relê a cada 5 s; "não li" aparece diferente de "vazio" (V37); só a leitura mais nova vale (V64). No servidor da loja o
// servidor busca na nuvem.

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
  perfil: { usuario: string | null; nome: string | null; segue: boolean | null } | null;
  conta: string | null;
  conectada: boolean;
  janela: { aberta: boolean; ate: string | null };
};

/** O texto vai em UTF-8 e com até 1.000 bytes (regra do Instagram) — a conta é a mesma do servidor. */
const MAX_BYTES = 1000;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const DESCRICAO: Record<string, string> = {
  imagem: '[foto]',
  audio: '[áudio]',
  video: '[vídeo]',
  arquivo: '[arquivo]',
  compartilhamento: '[publicação compartilhada]',
  story: '[menção no story]',
  reel: '[reel]',
  outro: '[mensagem que o Instagram não mostra aqui]',
};

/** Pontos de partida para quem atende — vão para o campo; a pessoa ajusta e envia. */
const PRONTAS = [
  'Oi! Aqui é da equipe da loja. Como posso ajudar?',
  'Nosso cardápio está no link da bio. Pode pedir por lá!',
  'Vou confirmar e já te respondo por aqui.',
];

function quemDaLoja(m: Mensagem): string {
  if (m.autor === 'loja') return 'loja · pelo app do Instagram';
  if (m.autor === 'robo') return 'robô';
  return m.autorNome ?? 'equipe';
}

function dataHora(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function ConversaDoInstagram({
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
      const r = (await api.atendimentoInstagram(id)) as Conversa;
      if (atual.current !== id || n !== ultimaLeitura.current) return;
      setConversa(r);
      setErro('');
    } catch (e: any) {
      if (atual.current === id && n === ultimaLeitura.current) setErro(e?.message || 'não foi possível ler o Direct agora');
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
    if (bytes(t) > MAX_BYTES) return setAviso('Mensagem longa demais para o Instagram (até 1.000 caracteres simples).');
    setAviso('');
    setEnviando(true);
    try {
      if (antesDeEnviar && !(await antesDeEnviar())) return;
      await api.atendimentoResponderInstagram(c.id, t);
      escrita.saiu(t);
      toast.success('Enviada no Direct da loja.');
      area.current?.irAoFim();
      await ler(c.id);
    } catch (e: any) {
      setAviso(e?.message || 'Não foi possível enviar agora.');
    } finally {
      setEnviando(false);
    }
  }

  const mensagens = conversa?.mensagens ?? [];
  const copiloto = useCopiloto({
    casoId: c.id,
    mensagens: mensagens
      .filter((m) => m.estado !== 'apagada')
      .map((m) => ({ de: m.autor === 'cliente' ? ('cliente' as const) : m.autor === 'robo' ? ('robo' as const) : ('loja' as const), texto: m.texto || DESCRICAO[m.tipo] || '' })),
    prontas: PRONTAS,
    aoSugerir: (t) => {
      setAviso('');
      escrita.trocar(t);
    },
  });

  const perfil = conversa?.perfil;
  const usuario = perfil?.usuario ? `@${perfil.usuario}` : c.detalhe?.instagram?.usuario ? `@${c.detalhe.instagram.usuario}` : null;
  const nome = perfil?.nome || c.cliente || 'o cliente';
  const janelaAberta = !!conversa?.janela.aberta;
  const podeEscrever = aberto && podeResponder && !!conversa?.conectada && janelaAberta;

  const naoLi = erro && conversa && (
    <LinhaDaConversa tom="erro" role="alert">
      Não consegui ler o Direct agora ({erro}). Mostrando a última leitura; tentando de novo em instantes.
    </LinhaDaConversa>
  );
  const desconectada = aberto && conversa && !conversa.conectada && (
    <LinhaDaConversa tom="atencao">
      O Instagram da loja não está conectado: para responder, conecte em Delivery › Configurações › Atendimento, grupo &quot;Instagram Direct&quot;, ou responda pelo app do
      Instagram.
    </LinhaDaConversa>
  );
  const quemResponde = aberto && conversa?.conectada && janelaAberta && !podeResponder && (
    <LinhaDaConversa>Quem responde no Instagram é a gerência ou a supervisão.</LinhaDaConversa>
  );
  const daJanela = aberto && conversa && (
    <LinhaDaConversa id={`ig-janela-${c.id}`} tom={janelaAberta ? 'nota' : 'atencao'}>
      {janelaAberta
        ? `⏱️ Pode responder até ${dataHora(conversa.janela.ate)}`
        : 'Passaram 24 h da última mensagem do cliente: o Instagram não deixa a loja responder agora. Quando ele escrever de novo, a conversa abre.'}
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
    <MolduraDaConversa cheia={cheia} id={`ig-${c.id}`} nome={`Direct do Instagram com ${usuario ?? nome}`} aoLado={conversa?.conta && `pela conta @${conversa.conta}`}>
      <AreaDasMensagens
        ref={area}
        cheia={cheia}
        rotulo="Mensagens do Direct"
        ultima={mensagens.at(-1)?.id}
        nota={
          conversa && (
            <>
              {perfil && (
                <p className="break-words">
                  {perfil.nome ? `${perfil.nome} · ` : ''}
                  {perfil.segue === true ? 'segue a loja' : perfil.segue === false ? 'não segue a loja' : 'perfil do Instagram'} · o Instagram não manda telefone
                </p>
              )}
              <p className="break-words">
                {cheia && conversa.conta ? `Pela conta @${conversa.conta}. ` : ''}A resposta vai até 24 h depois da última mensagem do cliente (regra do Instagram) e também aparece no app
                do Instagram da loja.
              </p>
            </>
          )
        }
      >
        {conversa === null ? (
          <p role={erro ? 'alert' : undefined} className="break-words py-6 text-center text-sm text-secondary-foreground">
            {erro ? `Não consegui ler o Direct agora (${erro}). Tentando de novo em instantes.` : 'Carregando o Direct…'}
          </p>
        ) : mensagens.length === 0 ? (
          <p className="py-6 text-center text-sm text-secondary-foreground">Ainda não há mensagens desta conversa.</p>
        ) : (
          mensagens.map((m, i) => {
            const daLoja = m.direcao === 'saida';
            const apagada = m.estado === 'apagada';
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
                  aoEncaminhar={!daLoja && !apagada && aoEncaminhar && m.texto?.trim() ? () => aoEncaminhar(m.texto!.trim()) : undefined}
                >
                  <span className={`whitespace-pre-wrap break-words ${apagada ? 'italic opacity-80' : ''}`}>
                    {apagada ? 'mensagem apagada pelo cliente' : m.texto || DESCRICAO[m.tipo] || ''}
                  </span>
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
          rotulo={`Escrever para ${nome} no Instagram`}
          exemplo="Escreva no Direct"
          enviarPor="Enviar pelo Instagram"
          prontas={PRONTAS}
          copiloto={copiloto}
          limite={{ usado: bytes(escrita.texto), max: MAX_BYTES }}
          descritoPor={`ig-janela-${c.id}`}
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
