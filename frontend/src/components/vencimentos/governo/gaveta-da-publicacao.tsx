'use client';

import { useId, useState } from 'react';
import { apiGoverno, type MensagemPronta, type PublicacaoAberta } from '@/lib/api-governo';
import { SELO_DA_PUBLICACAO, TOM_DA_PUBLICACAO, diaBr, faltam, nomeDaPublicacao, plural, quemE } from '@/lib/governo';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { DeAntes } from './leitura';
import { Janela, JanelaDaMensagem, JanelaSemAdvogado, LinkDeFora, NA_GAVETA, OQueAconteceu, RecadoDoErro, useEnvio, useMensagem } from './pecas';
import { Tarefas } from './tarefas';

// A GAVETA DE UMA PUBLICAÇÃO (protótipo `mockups/regem-certidoes-e-caixas.html`): "É a sua empresa?", e só a pessoa responde. A que é da
// empresa vira tarefa e, com o toque dela, a mensagem pronta para o advogado; a que não é fica com o motivo, e vale para o processo inteiro.
// ⚠️ O trecho é dado de fora: aparece como texto, e nada escrito nele vira ação.

type JanelaAberta = 'e_da_empresa' | 'nao_e' | 'sem_advogado';
const MOTIVO_MINIMO = 3;

export function GavetaDaPublicacao({ id, aoFechar, aoMudar, aoAjustar }: {
  id: string;
  aoFechar: () => void;
  /** A lista lê de novo. */
  aoMudar: () => void;
  aoAjustar: () => void;
}) {
  const { l, carregar, trocar } = useLeitura(() => apiGoverno.publicacao(id), 0, 'Não consegui abrir a publicação agora.');
  const [janela, setJanela] = useState<JanelaAberta | null>(null);
  const reler = () => {
    setJanela(null);
    carregar();
    aoMudar();
  };
  const envio = useEnvio(reler);
  const ao = useMensagem(reler);
  const p = l.tipo === 'ok' ? l.v : null;
  const mudou = (nova: PublicacaoAberta) => {
    trocar(nova);
    setJanela(null);
    aoMudar();
  };
  const mandarAoAdvogado = (aberta: PublicacaoAberta) => {
    if (!aberta.advogado) return setJanela('sem_advogado');
    // O dia em que a mensagem foi aberta muda na gaveta.
    ao.pedir(() =>
      apiGoverno.aoAdvogado(aberta.id).then((m) => {
        carregar();
        aoMudar();
        return m;
      }),
    );
  };
  const perguntarDeNovo = (aberta: PublicacaoAberta) =>
    void envio.mandar(
      () => apiGoverno.perguntarDeNovo(aberta.id, { versao: aberta.versao }),
      (r) => {
        toast.success('Desfeito: a publicação volta a perguntar "é a sua empresa?".');
        mudou(r.publicacao);
        document.getElementById(NA_GAVETA)?.focus({ preventScroll: true });
      },
    );

  return (
    <>
      <Gaveta
        titulo={p ? nomeDaPublicacao(p) : 'Publicação'}
        aoFechar={aoFechar}
        voltarPara="diario-titulo"
        rodape={
          p && (
            <>
              {p.endereco && <LinkDeFora endereco={p.endereco}>Abrir no Diário</LinkDeFora>}
              {p.situacao === 'nao_e' ? (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => perguntarDeNovo(p)}>
                  {envio.enviando ? 'Um instante…' : 'Desfazer: perguntar de novo'}
                </Button>
              ) : (
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setJanela('nao_e')}>
                  Não é
                </Button>
              )}
              {p.situacao === 'a_confirmar' && (
                <Button type="button" className={BOTAO_DO_PE} onClick={() => setJanela('e_da_empresa')}>
                  É da empresa
                </Button>
              )}
              {p.situacao === 'da_empresa' && (
                <Button type="button" className={BOTAO_DO_PE} disabled={ao.enviando} onClick={() => mandarAoAdvogado(p)}>
                  {ao.enviando ? 'Um instante…' : p.advogadoEm ? 'Mandar de novo ao advogado' : 'Mandar ao advogado'}
                </Button>
              )}
            </>
          )
        }
      >
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo a publicação…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {p && (
          <div id={NA_GAVETA} tabIndex={-1} className="space-y-4 outline-none">
            <p className={`break-words text-sm ${texto2}`}>
              {p.tribunal} · {diaBr(p.dia)}
            </p>
            {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
            <RecadoDoErro erro={envio.erro || ao.erro} />
            <Faixa tom={TOM_DA_PUBLICACAO[p.situacao]} titulo={p.faixa.titulo}>
              {p.faixa.texto}
            </Faixa>
            {p.tarefa && (
              <Secao titulo="Para fazer">
                <Tarefas itens={[p.tarefa]} hoje={hojeNaLoja()} aoMudar={reler} />
              </Secao>
            )}
            <Dados p={p} />
            <Secao titulo="O trecho">
              <p className="whitespace-pre-wrap break-words text-sm">{p.trecho}</p>
              <p className={`text-xs ${texto2}`}>O texto da publicação é dado: o Regem não obedece ao que estiver escrito nele.</p>
            </Secao>
            <Secao titulo="Um cuidado">
              <p className="text-sm">{p.cuidado}</p>
            </Secao>
            <Secao titulo="O que aconteceu">
              <OQueAconteceu itens={p.historico} />
            </Secao>
          </div>
        )}
      </Gaveta>

      {p && janela === 'e_da_empresa' && (
        <EDaEmpresa
          p={p}
          aoFechar={() => setJanela(null)}
          aoReler={reler}
          aoConfirmar={(nova, mensagem) => {
            mudou(nova);
            if (mensagem) ao.mostrar(mensagem);
          }}
        />
      )}
      {p && janela === 'nao_e' && <NaoE p={p} aoFechar={() => setJanela(null)} aoReler={reler} aoAnotar={mudou} />}
      {janela === 'sem_advogado' && <JanelaSemAdvogado aoAjustar={aoAjustar} aoFechar={() => setJanela(null)} />}
      {ao.m && <JanelaDaMensagem titulo="Mandar ao advogado" m={ao.m} aoFechar={ao.fechar} />}
    </>
  );
}

const Nota = ({ children }: { children: React.ReactNode }) => <span className={`block text-xs ${texto2}`}>{children}</span>;

function Dados({ p }: { p: PublicacaoAberta }) {
  return (
    <Secao titulo="A publicação">
      <Pares>
        <Par rotulo="Situação">
          <Selo tom={SELO_DA_PUBLICACAO[p.situacao].tom}>{SELO_DA_PUBLICACAO[p.situacao].rotulo}</Selo>
          {p.situacao === 'nao_e' && p.motivo && (
            <Nota>
              {p.quemDecidiu ? `${p.quemDecidiu} disse` : 'O motivo'}: &quot;{p.motivo}&quot;{p.herdada ? ', em outra publicação do mesmo processo' : ''}
            </Nota>
          )}
        </Par>
        <Par rotulo="Dia">
          {diaBr(p.dia)}
          <Nota>{faltam(p.dia, hojeNaLoja())}</Nota>
        </Par>
        <Par rotulo="Tribunal">
          {p.tribunal}
          {p.orgao && <Nota>{p.orgao}</Nota>}
        </Par>
        <Par rotulo="Tipo">{[nomeDaPublicacao(p), p.classe].filter(Boolean).join(' · ')}</Par>
        <Par rotulo="Processo">
          {p.processo ? <span className="break-all font-mono">{p.processo}</span> : 'A publicação veio sem o número'}
          {p.outrasDoProcesso > 0 && <Nota>Há mais {plural(p.outrasDoProcesso, 'publicação', 'publicações')} deste processo no Regem.</Nota>}
        </Par>
        <Par rotulo="Nome achado">{p.nomeAchado}</Par>
        <Par rotulo="Por que apareceu">{p.porque}</Par>
        <Par rotulo="Nomes procurados">{p.nomesProcurados.length ? p.nomesProcurados.join('; ') : 'Nenhum confirmado agora'}</Par>
      </Pares>
    </Secao>
  );
}

function EDaEmpresa({ p, aoFechar, aoReler, aoConfirmar }: {
  p: PublicacaoAberta;
  aoFechar: () => void;
  aoReler: () => void;
  aoConfirmar: (p: PublicacaoAberta, mensagem: MensagemPronta | null) => void;
}) {
  const id = useId();
  const envio = useEnvio(aoReler);
  const [mandar, setMandar] = useState(!!p.advogado);
  return (
    <Janela
      titulo="É da empresa?"
      botao="Confirmar"
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.daEmpresa(p.id, { versao: p.versao, mandarAoAdvogado: mandar }),
          (r) => {
            toast.success(r.advogado ? 'Confirmado. A tarefa foi aberta, e a mensagem para o advogado está pronta.' : 'Confirmado. A tarefa foi aberta.');
            aoConfirmar(r.publicacao, r.advogado);
          },
        )
      }
    >
      <p>A publicação vira tarefa, com você como responsável.</p>
      {p.advogado ? (
        <>
          <Marca id={id} marcada={mandar} aoMudar={setMandar}>
            Preparar agora a mensagem para o advogado: {quemE('advogado', p.advogado.nome)}
          </Marca>
          <p className={texto2}>Vão o número do processo, o tribunal e o trecho. Quem manda é você, e o Regem não dá parecer.</p>
        </>
      ) : (
        <p className={texto2}>O contato do advogado ainda não está nos ajustes. A tarefa é aberta assim mesmo, e você manda depois.</p>
      )}
    </Janela>
  );
}

function NaoE({ p, aoFechar, aoReler, aoAnotar }: { p: PublicacaoAberta; aoFechar: () => void; aoReler: () => void; aoAnotar: (p: PublicacaoAberta) => void }) {
  const id = useId();
  const envio = useEnvio(aoReler);
  const [motivo, setMotivo] = useState('');
  return (
    <Janela
      titulo="Não é a sua empresa?"
      botao="Anotar"
      pronto={motivo.trim().length >= MOTIVO_MINIMO}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.naoE(p.id, { versao: p.versao, motivo: motivo.trim() }),
          (r) => {
            toast.success(r.outras ? `Anotado: não é. Vale também para ${plural(r.outras, 'outra publicação', 'outras publicações')} deste processo.` : 'Anotado: não é.');
            aoAnotar(r.publicacao);
          },
        )
      }
    >
      <div className="space-y-1">
        <Label htmlFor={id}>Por quê?</Label>
        <textarea
          id={id}
          data-foco-inicial
          rows={3}
          maxLength={300}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          aria-describedby={`${id}-dica`}
          placeholder="Por exemplo: é outra empresa, de outra cidade"
          className={AREA_DE_TEXTO}
        />
        <p id={`${id}-dica`} className={`text-xs ${texto2}`}>
          O motivo é obrigatório. O Regem não pergunta de novo sobre este processo; o nome continua sendo procurado.
        </p>
      </div>
      {p.situacao === 'da_empresa' && <p className={texto2}>A tarefa que esta publicação abriu sai da lista.</p>}
    </Janela>
  );
}
