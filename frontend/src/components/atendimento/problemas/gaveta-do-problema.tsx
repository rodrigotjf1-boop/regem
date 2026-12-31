'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { CorpoDaGaveta, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { letrasDe, NA_CENTRAL } from '@/lib/avaliacoes';
import { quantos } from '@/lib/conciliacao';
import { diaCurto } from '@/lib/prazos-pessoas';
import { brindeEscrito, NOME_DO_NAO, ondeFoi, oQueFaltaNaMeta, O_QUE_A_COZINHA_DISSE, porOndeSaiu, precoDaMensagem, quandoFoi, type Brinde, type ProblemaAberto } from '@/lib/problemas';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { MandarComBrinde, MandarPaga, NaoMandar, OQueACozinhaDisse, tratarMudanca, TrocarOBrinde, type PropsDoDialogo } from './dialogos-do-problema';

// UMA PESSOA QUE TEVE PROBLEMA (protótipo `mockups/regem-avaliacoes-e-clientes.html`): o que aconteceu com a hora de cada passo, quem ela é, a mensagem
// que se lê antes de mandar, o que vai junto e o prazo. O que ela escreveu aparece como citação, e nada dali vira link nem ação.

const CORPO = 'problema-aberto';

export function GavetaDoProblema({ id, nome, voltarPara, aoFechar, aoMudar }: { id: string; nome: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta<ProblemaAberto>(() => apiProblemas.um(id), 'Não consegui abrir esta pessoa agora.');
  if (g)
    return (
      <Aberto
        p={g}
        voltarPara={voltarPara}
        aoFechar={aoFechar}
        aoTrocar={(p) => {
          if (p) trocar(p);
          else carregar();
          aoMudar();
        }}
      />
    );
  return (
    <Gaveta titulo={nome} aoFechar={aoFechar} voltarPara={voltarPara} rodape={<Fechar aoFechar={aoFechar} />}>
      <CorpoDaGaveta estado={estado} lendo="Lendo o que aconteceu" tentar={carregar}>
        {() => null}
      </CorpoDaGaveta>
    </Gaveta>
  );
}

const Fechar = ({ aoFechar }: { aoFechar: () => void }) => (
  <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
    Fechar
  </Button>
);

const MANDADA = 'Mandada. Eu conto quando a pessoa voltar.';
type Janela = 'mandar' | 'paga' | 'trocar' | 'cozinha' | 'nao_mandar' | null;
/** O que o texto ainda não pode: vazio quando já dá para mandar. */
function faltaNoTexto(texto: string, letras: { min: number; max: number }): string {
  const n = letrasDe(texto);
  if (n < letras.min) return 'Escreva um pouco mais: a mensagem está curta.';
  return n > letras.max ? `A mensagem passou de ${letras.max} letras.` : '';
}

function Aberto({ p, voltarPara, aoFechar, aoTrocar }: { p: ProblemaAberto; voltarPara: string; aoFechar: () => void; aoTrocar: (p: ProblemaAberto | null) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [janela, setJanela] = useState<Janela>(null);
  /** O que a pessoa escreveu. Nulo: vale o texto do servidor, que muda quando a cozinha responde. */
  const [escrito, setEscrito] = useState<string | null>(null);
  const [recusa, setRecusa] = useState('');
  /** O brinde trocado aqui. Vale para o que a tela mostrava: mudou a pessoa ou o limite, volta o do servidor. */
  const [troca, setTroca] = useState<{ versao: number; brinde: Brinde | null } | null>(null);

  const texto = escrito ?? p.mensagem?.texto ?? '';
  const vai = texto.trim();
  const brinde = troca?.versao === p.versao ? troca.brinde : (p.junto?.brinde ?? null);
  const falta = p.mensagem ? faltaNoTexto(vai, p.mensagem.letras) : '';
  const naMeta = p.paga && oQueFaltaNaMeta(p.paga.modelo);
  /** Só o presidente recebe o preço, e só ele fala com a Meta. */
  const preco = precoDaMensagem(p.paga?.preco ?? null);
  const manda = p.sit === 'mandar' && p.podeMandar;
  const decide = p.sit === 'mandar' || p.sit === 'conferir' || p.sit === 'fechada';

  const gravou = (nova: ProblemaAberto, recado: string) => {
    setJanela(null);
    setTroca(null);
    toast.success(recado);
    aoTrocar(nova);
  };
  /** Mandar tem três desfechos, e só o servidor sabe qual foi. */
  const mandou = (nova: ProblemaAberto, recado: string) => {
    if (nova.desculpa && !nova.incerta) return gravou(nova, recado);
    setJanela(null);
    setTroca(null);
    if (nova.incerta) toast.info('O WhatsApp não confirmou. Olhe a conversa e diga aqui se ela chegou.', 9000);
    else toast.error('A mensagem não saiu. Nada foi gasto.', 9000);
    aoTrocar(nova);
  };
  const mudou: PropsDoDialogo['aoMudar'] = (nova, recado) => {
    setJanela(null);
    setTroca(null);
    toast.error(recado, 9000);
    aoTrocar(nova);
  };
  /** O que se faz com um toque só. O recado diz o que ficou, e o servidor devolve a pessoa como ela está. */
  const comUmToque = (oQue: string, chamar: (pedido: string) => Promise<ProblemaAberto>, recado: string, feito = gravou) =>
    void envio.mandar(
      { oQue, id: p.id, versao: p.versao, vai },
      chamar,
      (nova) => feito(nova, recado),
      (e) => {
        if (e.code !== 'TEXTO_RECUSADO') return tratarMudanca(e, mudou);
        setRecusa(handleApiError(e, 'O texto não pode ir assim.'));
        return true;
      },
    );
  const mandar = () => {
    if (falta) return;
    if (brinde) return setJanela('mandar');
    comUmToque('mandar', (pedido) => apiProblemas.mandar(p.id, { pedido, versao: p.versao, texto: vai, brinde: '', marca: '', paga: false }), MANDADA, mandou);
  };
  const doDialogo = { p, voltarPara: CORPO, aoFechar: () => setJanela(null), aoMudar: mudou };
  const { enviando } = envio;

  const pedirALiberacao = () =>
    void envio.mandar({ oQue: 'modelo' }, apiProblemas.modelo, ({ modelo }) => {
      toast.success(modelo === 'aprovado' ? 'A Meta já liberou o texto.' : 'Pedido feito. A Meta costuma responder em minutos.');
      aoTrocar(null);
    });

  return (
    <Gaveta
      titulo={p.nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Fechar aoFechar={aoFechar} />
          {decide && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setJanela('nao_mandar')}>
              Não mandar
            </Button>
          )}
          {p.podePedirFoto && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => comUmToque('foto', () => apiProblemas.pedirFoto(p.id, p.versao), 'Pedido mandado, com educação e sem duvidar.')}>
              Pedir uma foto
            </Button>
          )}
          {p.sit === 'conferir' && (
            <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setJanela('cozinha')}>
              Já perguntei
            </Button>
          )}
          {manda && p.junto?.brinde && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setJanela('trocar')}>
              Trocar o brinde
            </Button>
          )}
          {manda && (
            <Button type="button" className={BOTAO_DO_PE} disabled={enviando || !!falta} onClick={mandar}>
              {enviando ? 'Mandando…' : brinde || p.conferencia?.resposta === 'saiu_certo' ? 'Mandar' : 'Mandar só a desculpa'}
            </Button>
          )}
          {p.sit === 'fechada' && p.podeMandar && !p.esperando && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => comUmToque('esperar', () => apiProblemas.esperar(p.id, p.versao), 'Combinado. Pergunto de novo na véspera do prazo.')}>
              Esperar a pessoa chamar
            </Button>
          )}
          {p.sit === 'fechada' && p.podeMandar && !naMeta && (
            <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setJanela('paga')}>
              {preco ? `Mandar por ${preco}` : 'Mandar a mensagem paga'}
            </Button>
          )}
          {p.podePedirAoPresidente && !p.pediramAoPresidente && (
            <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => comUmToque('presidente', () => apiProblemas.pedirAoPresidente(p.id, p.versao), 'Pedido feito, com o prazo.')}>
              Pedir ao presidente
            </Button>
          )}
          {p.podeEncerrar && (
            <Button
              type="button"
              variant="outline"
              className={BOTAO_DO_PE}
              disabled={enviando}
              onClick={() => comUmToque('falei', () => apiProblemas.naoMandar(p.id, { versao: p.versao, motivo: 'falei' }), 'Anotado: a loja falou com a pessoa.')}
            >
              Já falei com a pessoa
            </Button>
          )}
          {p.podeVoltarAtras && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => comUmToque('voltar', () => apiProblemas.voltarAtras(p.id, p.versao), 'A pessoa voltou para a lista.')}>
              Voltar atrás
            </Button>
          )}
        </>
      }
    >
      <div id={CORPO} className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial data-problema={p.sit}>
        <p className={`break-words ${texto2}`}>{[ondeFoi(p), p.motivoNome].filter(Boolean).join(' · ')}</p>
        <Faixa tom={p.topo.tom} titulo={p.topo.titulo}>
          {p.topo.texto}
          {p.incerta && (
            <span className="mt-2 flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={() => comUmToque('chegou', () => apiProblemas.chegou(p.id, { versao: p.versao, chegou: true }), 'Anotado: ela chegou.')}>
                Chegou
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={enviando}
                onClick={() => comUmToque('nao_chegou', () => apiProblemas.chegou(p.id, { versao: p.versao, chegou: false }), 'Anotado. Nada foi gasto, e dá para mandar de novo.')}
              >
                Não chegou
              </Button>
            </span>
          )}
        </Faixa>
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
        {p.naoSaiu && (
          <Faixa tom="crit" titulo="A última mensagem não saiu">
            {[`Em ${quandoFoi(p.naoSaiu)}.`, p.naoSaiu.motivo, 'Nada foi gasto.'].filter(Boolean).join(' ')}
          </Faixa>
        )}
        {p.pediramAoPresidente && !p.desculpa && (
          <Faixa tom="info" titulo={p.podeMandar ? `${p.pediramAoPresidente.por ?? 'O gerente'} pediu que você responda` : 'O presidente já recebeu o pedido'}>
            {`Em ${quandoFoi(p.pediramAoPresidente)}.`}
          </Faixa>
        )}

        <Secao titulo="O que aconteceu">
          <p className="break-words font-semibold">{p.oQue}.</p>
          <Pares>
            {p.passos.map(([hora, frase], i) => (
              <Par key={i} rotulo={hora}>
                {frase}
              </Par>
            ))}
          </Pares>
          {p.comentario && <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3">“{p.comentario}”</blockquote>}
          {p.porQue && <p className="break-words">{p.porQue}.</p>}
          {p.quemConfirmou && <p className={texto2}>{p.quemConfirmou === 'regem' ? 'Quem confirmou foi o Regem, pela hora de cada passo.' : 'Quem confirmou foi a equipe.'}</p>}
          {p.conferencia && <p className={`break-words ${texto2}`}>{`${O_QUE_A_COZINHA_DISSE[p.conferencia.resposta]}. ${p.conferencia.por ?? 'A equipe'} conferiu em ${quandoFoi(p.conferencia)}.`}</p>}
          {p.casoId && (
            <Link href={NA_CENTRAL(p.casoId)} className={LINK_DE_BOTAO}>
              {p.casoAberto ? 'Abrir o caso em Atendimento' : 'Ver o caso em Atendimento'}
            </Link>
          )}
        </Secao>

        <Secao titulo="Quem é">
          {p.quemE ? (
            <Pares>
              <Par rotulo="Costume">{p.quemE.costume}</Par>
              <Par rotulo="Desde o começo">{quantos(p.quemE.pedidos, 'pedido', 'pedidos')}</Par>
              <Par rotulo="Reclamações">{p.quemE.reclamacoes}</Par>
            </Pares>
          ) : (
            <p>Esta pessoa pediu para não ser analisada. O histórico dela não aparece, e a desculpa vale do mesmo jeito.</p>
          )}
        </Secao>

        {p.sit === 'conferir' && (
          <Secao titulo="O que falta">
            <p>Ninguém da loja confirmou ainda. Pergunte a quem montou antes de responder.</p>
            {p.fotoPedida && <p className={texto2}>{`A foto foi pedida em ${quandoFoi(p.fotoPedida)}. Se ela chegar, aparece na conversa.`}</p>}
          </Secao>
        )}

        {p.mensagem && (
          <Secao titulo="A mensagem">
            {p.podeMandar ? (
              <div className="space-y-1">
                <Label htmlFor={`${id}-texto`}>Pode mudar antes de mandar</Label>
                <textarea
                  id={`${id}-texto`}
                  rows={5}
                  maxLength={2000}
                  className={AREA_DE_TEXTO}
                  value={texto}
                  onChange={(e) => {
                    setEscrito(e.target.value);
                    setRecusa('');
                  }}
                  aria-describedby={`${id}-nota`}
                  aria-invalid={!!(falta || recusa) || undefined}
                />
                <p id={`${id}-nota`} role="status" className={cn('break-words', falta || recusa ? 'font-semibold text-destructive' : texto2)}>
                  {recusa || falta || `${letrasDe(texto)} de ${p.mensagem.letras.max} letras. Sem valor nem promessa: o brinde entra embaixo, com o código e a validade.`}
                </p>
              </div>
            ) : (
              <>
                <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3">{p.mensagem.texto}</blockquote>
                <p>Nesta empresa, quem manda é o presidente.</p>
              </>
            )}
          </Secao>
        )}

        {p.junto && (
          <Secao titulo="Vai junto">
            {brinde ? (
              <Pares>
                <Par rotulo="No próximo pedido">{brindeEscrito(brinde)}</Par>
                <Par rotulo="No limite">Cabe</Par>
                <Par rotulo="Vale por">{brinde.valeDias} dias</Par>
              </Pares>
            ) : (
              <p className="break-words">{p.junto.porQue ?? 'Nada: vai só a desculpa.'}</p>
            )}
          </Secao>
        )}

        {p.paga && (
          <Secao titulo="Por que não mandei">
            <p className="break-words">
              {`Passaram 24 horas da última mensagem da pessoa. Agora a mensagem é paga${preco ? `: ${preco}` : ''}. Ela sai com um texto que a Meta libera, e sem brinde.`}
            </p>
            {naMeta && (
              <Faixa tom="info" titulo={naMeta.titulo}>
                <span className="block">{naMeta.pedir && !preco ? `${naMeta.texto} Quem pede é o presidente.` : naMeta.texto}</span>
                {naMeta.pedir && preco && (
                  <Button type="button" size="sm" variant="outline" className="mt-2 h-auto min-h-10 whitespace-normal" disabled={enviando} onClick={pedirALiberacao}>
                    Pedir a liberação à Meta
                  </Button>
                )}
              </Faixa>
            )}
          </Secao>
        )}
        {decide && (
          <Secao titulo="O prazo da lei">
            <p>
              A compra foi pelo cardápio da loja. A resposta tem de sair até <b>{diaCurto(p.prazoDaLei)}</b>.
            </p>
          </Secao>
        )}

        {p.dispensa && (
          <Secao titulo="Por que não foi">
            <Pares>
              <Par rotulo="Motivo">{NOME_DO_NAO[p.dispensa.motivo]}</Par>
              <Par rotulo="Por">{p.dispensa.por ?? 'A equipe'}</Par>
              <Par rotulo="Em">{quandoFoi(p.dispensa)}</Par>
            </Pares>
          </Secao>
        )}

        {p.desculpa && (
          <Secao titulo="A desculpa">
            {p.desculpa.texto && <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3">{p.desculpa.texto}</blockquote>}
            <Pares>
              <Par rotulo="Mandada em">{quandoFoi(p.desculpa)}</Par>
              <Par rotulo="Por">{p.desculpa.por ?? 'A equipe'}</Par>
              {porOndeSaiu(p.desculpa.via) && <Par rotulo="Por onde">{porOndeSaiu(p.desculpa.via)}</Par>}
              <Par rotulo="Foi junto">{p.desculpa.brinde ? brindeEscrito({ nome: p.desculpa.brinde, valor: p.desculpa.valor }) : 'Nada'}</Par>
              {p.voltou ? <Par rotulo="Voltou a pedir em">{quandoFoi(p.voltou)}</Par> : p.desculpa.valeAte && <Par rotulo="Vale até">{diaCurto(p.desculpa.valeAte)}</Par>}
            </Pares>
          </Secao>
        )}
      </div>

      {janela === 'mandar' && brinde && (
        <MandarComBrinde
          {...doDialogo}
          texto={vai}
          brinde={brinde}
          aoGravar={(nova) => mandou(nova, MANDADA)}
          aoRecusar={(diz) => {
            setJanela(null);
            setRecusa(diz);
          }}
        />
      )}
      {janela === 'paga' && <MandarPaga {...doDialogo} aoGravar={(nova) => mandou(nova, 'Mandada. Só a desculpa, sem brinde.')} />}
      {janela === 'cozinha' && <OQueACozinhaDisse {...doDialogo} aoGravar={(nova) => gravou(nova, 'A mensagem ficou pronta para você ler.')} />}
      {janela === 'nao_mandar' && <NaoMandar {...doDialogo} aoGravar={(nova) => gravou(nova, 'Guardado.')} />}
      {janela === 'trocar' && (
        <TrocarOBrinde
          p={p}
          escolhido={brinde}
          voltarPara={CORPO}
          aoFechar={() => setJanela(null)}
          aoTrocar={(b) => {
            setTroca({ versao: p.versao, brinde: b });
            setJanela(null);
          }}
        />
      )}
    </Gaveta>
  );
}
