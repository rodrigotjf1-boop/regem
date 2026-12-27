'use client';

import { useEffect, useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { ConvencaoGravada, ConvencaoNaTela, PisoNaTela, PropostaDePiso, QualRecado, SindicatoNaTela } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { ConferirConvencao } from './conferir-convencao';
import { DialogoDoRecado } from './dialogo-do-recado';
import { FichaDaConvencao, idDaConvencao, idDoConferir, pedeConferencia, type OQueFazer } from './ficha-da-convencao';
import { FormularioDaConvencao } from './formulario-da-convencao';
import { GuardarAConvencao, soAMao } from './guardar-a-convencao';
import { Faixa } from './pecas';
import { PisoDaConvencao } from './piso-da-convencao';
import { QuadroDoEnvio } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// PESSOAS › PRAZOS E SINDICATO, parte "Sindicato" (DP-9 e DP-10): a convenção que cada loja segue. O Regem nunca diz sozinho qual é: isso é da
// contabilidade. O presidente guarda, confere e muda; a gerência lê só o que ela manda na rotina da loja dela.

const TITULO = 'sindicato-titulo';
const BOTAO = 'h-auto min-h-11 whitespace-normal';

type Aberta =
  | { v: 'guardar' }
  | { v: 'formulario'; de: ConvencaoNaTela | null; papelId: string | null; vez: number }
  | { v: 'conferir' | 'confirmou' | 'apagar'; c: ConvencaoNaTela }
  | { v: 'piso'; p: PisoNaTela; proposta: PropostaDePiso; c: ConvencaoNaTela }
  | { v: 'recado'; q: QualRecado; voltarPara: string };

const juntar = (nomes: string[]): string => (nomes.length < 2 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);

/** Os dois botões que só pedem um sim: a contabilidade confirmou, e apagar daqui. */
function UmSim({ c, oQue, aoFechar, aoMudou, aoGravar }: { c: ConvencaoNaTela; oQue: 'confirmou' | 'apagar'; aoFechar: () => void; aoMudou: (novo: SindicatoNaTela) => void; aoGravar: (r: ConvencaoGravada) => void }) {
  const envio = useEnvio();
  /** A que a pessoa viu: se mudar no meio, o próximo toque já é sobre o que está na tela agora. */
  const [vista, setVista] = useState(c);
  const apaga = oQue === 'apagar';
  const enviar = () =>
    void envio.mandar(
      { oQue, id: vista.id, versao: vista.versao },
      (pedido) => (apaga ? apiPrazos.apagarConvencao : apiPrazos.confirmadaConvencao)(vista.id, { versao: vista.versao, pedido }),
      aoGravar,
      (e) => {
        const novo = doErro<{ sindicato: SindicatoNaTela }>(e).sindicato;
        if (e.code !== 'SINDICATO_MUDOU' || !novo) return false;
        aoMudou(novo);
        setVista(novo.convencoes.find((x) => x.id === c.id) ?? vista);
        return false;
      },
    );
  return (
    <QuadroDoEnvio
      titulo={apaga ? 'Apagar esta convenção daqui?' : 'A contabilidade confirmou?'}
      confirmar={apaga ? 'Apagar' : 'Sim, confirmou'}
      pronto
      perigo={apaga}
      voltarPara={TITULO}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <div className="space-y-2 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <p className="break-words font-bold">
          {vista.nome} · {vista.lojas.texto}
        </p>
        {apaga ? (
          <>
            <p>Ela sai desta tela e das contas: a data-base, a multa e a homologação deixam de valer.</p>
            <p>O papel continua em Vencimentos, e o piso anotado continua em Contratação.</p>
          </>
        ) : (
          <>
            <p>Fica anotado que a contabilidade disse que esta é a convenção dessas lojas, com o seu nome e o dia de hoje.</p>
            <p>Se o papel mudar ou mais uma loja entrar, o Regem pede a confirmação de novo.</p>
          </>
        )}
      </div>
    </QuadroDoEnvio>
  );
}

export function ParteSindicato() {
  const { l, carregar, trocar } = useLeitura<SindicatoNaTela>(apiPrazos.sindicato, 0, 'Não consegui ler a convenção agora.');
  const [aberta, setAberta] = useState<Aberta | null>(null);
  const [foco, setFoco] = useState<string | null>(null);

  // O botão que abriu pode ter sumido com a gravação: o cursor vai ao que ficou no lugar, depois de a tela montar (ERR-1993).
  useEffect(() => {
    if (!foco) return;
    document.getElementById(foco)?.focus();
    setFoco(null);
  }, [foco]);

  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a convenção…
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-5">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );

  const s = l.v;
  const f = s.formulario;
  const fechar = () => setAberta(null);
  const comecar = () => setAberta(soAMao(s) ? { v: 'formulario', de: null, papelId: null, vez: 0 } : { v: 'guardar' });
  const perguntar = (voltarPara: string) => setAberta({ v: 'recado', q: { assunto: 'convencao' }, voltarPara });

  const gravou = (r: ConvencaoGravada, feito: string) => {
    trocar(r.sindicato);
    setAberta(null);
    const c = r.sindicato.convencoes.find((x) => x.id === r.id);
    setFoco(!c ? TITULO : pedeConferencia(c) ? idDoConferir(c.id) : idDaConvencao(c.id));
    toast.success(r.repetido ? 'Já estava gravado.' : feito);
  };
  /** Outra pessoa mudou no meio: a tela de baixo já mostra o que está guardado, e o formulário abre de novo com ele. */
  const abrirDeNovo = (novo: SindicatoNaTela, id: string) => {
    trocar(novo);
    const c = novo.convencoes.find((x) => x.id === id);
    setAberta(c ? { v: 'formulario', de: c, papelId: null, vez: Date.now() } : null);
  };

  const fazer = (c: ConvencaoNaTela, oQue: OQueFazer) => {
    if (oQue === 'mudar') setAberta({ v: 'formulario', de: c, papelId: null, vez: 0 });
    else if (oQue === 'recado') setAberta({ v: 'recado', q: { assunto: 'convencao', de: c.id }, voltarPara: idDaConvencao(c.id) });
    else setAberta({ v: oQue, c });
  };

  const perguntarQualE = s.comRecado && (
    <Button type="button" variant="outline" className={BOTAO} onClick={() => perguntar(TITULO)}>
      Perguntar à contabilidade qual é
    </Button>
  );
  const guardar = (
    <Button type="button" className={BOTAO} onClick={comecar}>
      Guardar a convenção
    </Button>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={TITULO} tabIndex={-1} className="font-display text-xl font-bold focus:outline-none">
          Sindicato
        </h2>
        {s.podeMudar && s.convencoes.length > 0 && (
          <Button type="button" variant="outline" className={BOTAO} onClick={comecar}>
            Guardar outra convenção
          </Button>
        )}
      </div>
      {l.velha && (
        <Faixa tom="warn" titulo="Não consegui atualizar" aoVivo>
          <p>{l.velha} O que está aqui é a leitura de antes.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={carregar}>
            Tentar de novo
          </Button>
        </Faixa>
      )}

      {s.convencoes.length === 0 ? (
        <EmptyState
          icon="📄"
          title="Nenhuma convenção guardada"
          description={
            s.podeMudar
              ? 'Baixe o PDF no site do sindicato ou no Mediador, do Ministério do Trabalho. O site do governo barra leitura automática, por isso ele entra pela sua mão.'
              : 'Quem guarda a convenção é o presidente. Quando houver uma, o que ela manda na rotina da loja aparece aqui.'
          }
          action={
            s.podeMudar && (
              <div className="flex flex-wrap justify-center gap-2">
                {guardar}
                {perguntarQualE}
              </div>
            )
          }
        />
      ) : (
        <>
          {s.podeMudar && s.semConvencao.length > 0 && (
            <Faixa tom="ouro" titulo={`Sem convenção guardada: ${juntar(s.semConvencao.map((x) => x.nome))}`}>
              <p>Se a convenção é a mesma, marque a loja em &quot;Mudar&quot;. Se é outra, guarde a dela.</p>
              {perguntarQualE && <div className="mt-2">{perguntarQualE}</div>}
            </Faixa>
          )}
          {s.convencoes.map((c) => (
            <FichaDaConvencao key={c.id} c={c} s={s} aoFazer={(o) => fazer(c, o)} aoAnotarPiso={(p) => p.proposta && setAberta({ v: 'piso', p, proposta: p.proposta, c })} />
          ))}
        </>
      )}

      {aberta?.v === 'guardar' && f && (
        <GuardarAConvencao
          s={s}
          formulario={f}
          voltarPara={TITULO}
          aoFechar={fechar}
          aoReler={trocar}
          aoSeguir={(papelId, agora) => {
            // O papel que já é de uma convenção guardada abre a dela, para mudar.
            const de = agora.convencoes.find((c) => papelId !== null && c.papel?.id === papelId) ?? null;
            setAberta({ v: 'formulario', de, papelId: de ? null : papelId, vez: 0 });
          }}
        />
      )}
      {aberta?.v === 'formulario' && f && (
        <FormularioDaConvencao
          key={`${aberta.de?.id ?? 'nova'}-${aberta.vez}`}
          formulario={f}
          de={aberta.de}
          papelId={aberta.papelId}
          voltarPara={TITULO}
          aoFechar={fechar}
          aoMudou={abrirDeNovo}
          aoGravar={(r) => gravou(r, aberta.de ? 'Convenção mudada.' : 'Convenção guardada. Falta conferir campo a campo.')}
        />
      )}
      {aberta?.v === 'conferir' && (
        <ConferirConvencao convencao={aberta.c} voltarPara={idDaConvencao(aberta.c.id)} aoFechar={fechar} aoMudou={trocar} aoGravar={(r) => gravou(r, 'Convenção conferida.')} />
      )}
      {(aberta?.v === 'confirmou' || aberta?.v === 'apagar') && (
        <UmSim c={aberta.c} oQue={aberta.v} aoFechar={fechar} aoMudou={trocar} aoGravar={(r) => gravou(r, aberta.v === 'apagar' ? 'Convenção apagada daqui.' : 'Confirmação anotada.')} />
      )}
      {aberta?.v === 'piso' && (
        <PisoDaConvencao
          funcao={aberta.p.funcao}
          proposta={aberta.proposta}
          onde={s.ondeOsPisos}
          voltarPara={idDaConvencao(aberta.c.id)}
          aoFechar={fechar}
          aoGravar={(todas) => {
            carregar();
            if (!todas) return;
            fechar();
            setFoco(idDaConvencao(aberta.c.id));
            toast.success('Piso anotado.');
          }}
        />
      )}
      {aberta?.v === 'recado' && <DialogoDoRecado q={aberta.q} voltarPara={aberta.voltarPara} aoFechar={fechar} aoMandar={carregar} />}
    </div>
  );
}
