'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiEsocial, type EsocialDaAdmissaoResposta, type EventoDoEsocial } from '@/lib/api-esocial';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { dataHoraLonga, quandoCurto } from '@/components/admissao/textos';
import { ConferirEEnviar } from './conferir-e-enviar';
import { DadosDoRegistro } from './dados-do-registro';
import { RegistroNaTela } from './registro-na-tela';
import { ROTULO_DO_ESTADO, TOM_DO_ESTADO, aceitoDe, chaveDosAceitos, estadoDoRegistro } from './estado-do-registro';

// O REGISTRO NO eSOCIAL na gaveta da admissão (frente 2 da contratação, mig 585; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "eSocial", parte 3). A gaveta da admissão (B2) monta com estas
// propriedades — nunca mude a assinatura sem combinar. Os estados: Com a contabilidade (o envio desligado: lançar o recibo e
// baixar os dados), Faltam dados, Pronto para enviar ("Conferir e enviar"), Enviando, A confirmar ("Consultar agora"), Aceito
// (o recibo) e Recusado (o motivo em linguagem de dono e "Enviar de novo"). Enquanto o envio espera a resposta, a gaveta relê a
// cada 20 s com a aba visível (a consulta ao eSocial é da rotina na nuvem). Uma ação por vez; depois de toda ação, relê.

export interface PropsDoEsocialDaAdmissao {
  /** A admissão aberta na gaveta. */
  admissaoId: string;
  /** Chamado depois de uma mudança que mexe na lista do que falta (o recibo chegou ou foi lançado), para a gaveta reler. */
  aoMudar: () => void;
}

const RELER_MS = 20_000;

/** Baixa o arquivo na hora (nada fica guardado no navegador). */
function baixarArquivo(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EsocialDaAdmissao({ admissaoId, aoMudar }: PropsDoEsocialDaAdmissao) {
  const [d, setD] = useState<EsocialDaAdmissaoResposta | null>(null);
  const [erro, setErro] = useState<{ texto: string; aviso: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [conferir, setConferir] = useState<EventoDoEsocial | null>(null);
  const [dados, setDados] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const vez = useRef(false);
  // Os aceitos da última leitura: quando um recibo chega pela consulta, a gaveta da admissão relê (a lista do que falta muda).
  const aceitosAntes = useRef<string | null>(null);
  const aoMudarRef = useRef(aoMudar);
  useEffect(() => {
    aoMudarRef.current = aoMudar;
  });

  /** Põe a resposta na tela; `true` = um aceito novo chegou e a gaveta da admissão já foi avisada. */
  const aplicar = useCallback((r: EsocialDaAdmissaoResposta): boolean => {
    const chave = chaveDosAceitos(r);
    const mudou = aceitosAntes.current !== null && aceitosAntes.current !== chave;
    aceitosAntes.current = chave;
    setD(r);
    setErro(null);
    if (mudou) aoMudarRef.current();
    return mudou;
  }, []);

  const carregar = useCallback(() => {
    void ler(
      () => apiEsocial.daAdmissao(admissaoId),
      (r) => void aplicar(r),
      (e) => {
        // A falta de acesso e a admissão de outra loja não são falha de leitura: a tela diz o porquê (V37).
        const aviso = e instanceof ApiError && (e.status === 403 || e.status === 404);
        setErro({ texto: aviso && e instanceof Error ? e.message : 'Não deu para ler o registro no eSocial agora. Nada se perdeu.', aviso });
      },
    );
  }, [admissaoId, aplicar, ler]);

  useEffect(() => {
    aceitosAntes.current = null;
    carregar();
  }, [carregar]);

  const estado = d ? estadoDoRegistro(d) : null;
  const esperando = estado?.tipo === 'enviando' || estado?.tipo === 'a_confirmar';
  useEffect(() => {
    if (!esperando) return;
    return lerComAbaVisivel(carregar, RELER_MS);
  }, [esperando, carregar]);

  /** Roda uma ação (uma por vez); `true` = deu certo. Depois da recusa, relê (o 409 se resolve com o estado de agora). */
  async function rodar(passo: () => Promise<EsocialDaAdmissaoResposta>, ok: string | null, avisar: boolean): Promise<boolean> {
    if (vez.current) return false;
    vez.current = true;
    setOcupado(true);
    ler.invalidar();
    try {
      const r = await passo();
      const jaAvisou = aplicar(r);
      if (ok) toast.success(ok);
      if (avisar && !jaAvisou) aoMudarRef.current();
      return true;
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu certo. Tente de novo.');
      carregar();
      return false;
    } finally {
      vez.current = false;
      setOcupado(false);
    }
  }

  async function baixar() {
    if (vez.current) return;
    vez.current = true;
    setOcupado(true);
    try {
      const { blob, nome } = await apiEsocial.paraAContabilidade(admissaoId);
      baixarArquivo(blob, nome ?? 'esocial-para-a-contabilidade.txt');
      toast.success('Arquivo baixado. Mande à contabilidade e não o deixe esquecido no computador.');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu para baixar o arquivo. Tente de novo.');
    } finally {
      vez.current = false;
      setOcupado(false);
    }
  }

  if (!d || !estado)
    return erro ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 basis-60">{erro.texto}</span>
        {!erro.aviso && (
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    ) : (
      <p className={`m-0 text-sm ${texto2}`}>Lendo o registro no eSocial…</p>
    );

  const nome = d.primeiroNome;
  const preliminar = aceitoDe(d.envios, 'S-2190');

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Selo tom={TOM_DO_ESTADO[estado.tipo]}>{ROTULO_DO_ESTADO[estado.tipo]}</Selo>
        {erro && !erro.aviso && (
          <span className={`text-xs ${texto2}`} role="status">
            A última leitura falhou; o que está na tela é de antes.
          </span>
        )}
      </div>

      {preliminar && estado.tipo !== 'aceito' && (
        <p className="m-0">
          O registro preliminar (S-2190) foi aceito {preliminar.respondidoEm ? `em ${dataHoraLonga(preliminar.respondidoEm)}` : ''}: recibo{' '}
          <span className="font-mono">{preliminar.recibo}</span>.
        </p>
      )}

      <RegistroNaTela
        d={d}
        estado={estado}
        ocupado={ocupado}
        aoConferir={setConferir}
        aoInformarDados={() => setDados(true)}
        aoConsultar={() => void rodar(() => apiEsocial.consultar(admissaoId), null, false)}
        aoLancarRecibo={(evento, recibo) => rodar(() => apiEsocial.lancarRecibo(admissaoId, evento, recibo), 'Recibo lançado. O registro está aceito no Regem.', true)}
        aoBaixar={() => void baixar()}
      />

      {(estado.tipo === 'pronto' || estado.tipo === 'faltam') && (
        <p className={`m-0 border-t border-border pt-2 text-xs ${texto2}`}>Prazo: até a véspera do 1º turno. A 1ª convocação fica travada até o recibo.</p>
      )}
      {d.envios.length > 0 && estado.tipo !== 'aceito' && (
        <p className={`m-0 text-xs ${texto2}`}>
          Último envio: {quandoCurto(d.envios[0].enviadoEm ?? d.envios[0].conferidoEm)}
          {d.envios[0].conferidoPorNome ? `, conferido por ${d.envios[0].conferidoPorNome}` : ''}.
        </p>
      )}

      {conferir && (
        <ConferirEEnviar
          nome={nome}
          evento={conferir}
          resumo={d.resumo}
          aoFechar={() => setConferir(null)}
          aoEnviar={() => rodar(() => apiEsocial.enviar(admissaoId, conferir), 'Enviado. A resposta do eSocial aparece aqui.', true)}
        />
      )}
      {dados && (
        <DadosDoRegistro
          matricula={d.matricula}
          dataInicio={d.dataInicio}
          aoFechar={() => setDados(false)}
          aoGravar={(mudanca) => rodar(() => apiEsocial.gravarDados(admissaoId, mudanca), 'Gravado.', true)}
        />
      )}
    </div>
  );
}
