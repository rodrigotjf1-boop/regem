'use client';

import { useState } from 'react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { corpoDoCaso, faltaNoCaso, formDoCaso, LETRAS, mudouAlgo, ORGAOS, primeiroDia, RESPONDEM, TIPOS_DO_CASO, type CasoAberto, type FormDoCaso, type Orgao, type Responde } from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { Campo, CampoDoDia, Escolhas, ligado } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { RecadoDoErro } from '../governo/pecas';
import { abrirEmOutraAba } from '../pecas';
import { CamposDoPrazo, useEnvio, useTentativa, type DaJanela } from './pecas';

// CONFERIR E CORRIGIR (protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-3): a pessoa olha a foto e diz o que está escrito. Vale o prazo do papel; a tabela das leis
// só confere, no servidor. Quem não deixou papel tem só o órgão e o que ele falou.

const FORMULARIO = 'fiscal-dados';
export const verOPapel = (id: string) => abrirEmOutraAba(async () => (await apiFiscal.arquivo(id)).blob, 'papel-do-fiscal');

export function CampoDoOrgao({ id, orgao, nome, erro, aoMudar, semEscolha }: { id: string; orgao: Orgao | ''; nome: string; erro?: string; aoMudar: (c: { orgao: Orgao | ''; orgaoNome: string }) => void; semEscolha?: string }) {
  return (
    <>
      <Campo id={id} rotulo="De que órgão">
        <Select id={id} value={orgao} onChange={(e) => aoMudar({ orgao: e.target.value as Orgao | '', orgaoNome: '' })}>
          {semEscolha && <option value="">{semEscolha}</option>}
          {ORGAOS.map((o) => (
            <option key={o.v} value={o.v}>
              {o.rotulo}
            </option>
          ))}
        </Select>
      </Campo>
      {orgao === 'outro' && (
        <Campo id={`${id}-nome`} rotulo="Nome do órgão" erro={erro}>
          <Input id={`${id}-nome`} value={nome} maxLength={LETRAS.orgaoNome} autoComplete="off" onChange={(e) => aoMudar({ orgao, orgaoNome: e.target.value })} {...ligado(`${id}-nome`, { erro })} />
        </Campo>
      )}
    </>
  );
}

export function DadosDoPapel({ g, voltarPara, aoGuardar, aoFechar, aoMudar }: DaJanela & {
  g: CasoAberto;
  voltarPara: string;
  /** O papel conferido pode passar a ter outro id. */
  aoGuardar: (id: string) => void;
}) {
  const conferindo = g.papel === 'na_caixa';
  const visita = g.papel === 'sem_papel';
  const envio = useEnvio({ aoFechar, aoMudar });
  const { caixa, tentou, tentar } = useTentativa<HTMLFormElement>();
  const [f, setF] = useState<FormDoCaso>(() => formDoCaso(g.campos));
  const mudar = (campos: Partial<FormDoCaso>) => setF((a) => ({ ...a, ...campos }));
  const hoje = g.agora.dia;
  const falta = faltaNoCaso(f, { hoje, papel: g.papel, conferindo });
  const erro = tentou ? falta : {};

  const guardar = () => {
    tentar();
    if (Object.keys(falta).length) return envio.setErro('Confira os campos marcados.');
    const corpo = corpoDoCaso(f, g.campos, g.versao, g.papel);
    if (!conferindo && !mudouAlgo(corpo)) {
      toast.info('Nada mudou.');
      return aoFechar();
    }
    void envio.mandar(
      () => (conferindo ? apiFiscal.conferir(g.id, corpo) : apiFiscal.corrigir(g.id, corpo)),
      (r) => {
        toast.success(!conferindo ? 'Guardado.' : f.prazoComo === 'sem' ? 'Guardado. Falta saber quanto tempo a loja tem.' : 'Guardado. O prazo já está na conta.');
        aoMudar();
        aoGuardar(r.id);
      },
    );
  };

  return (
    <Gaveta
      titulo={conferindo ? 'Conferir o papel' : 'Corrigir'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={FORMULARIO} className={BOTAO_DO_PE} disabled={envio.enviando}>
            {envio.enviando ? 'Um instante…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <form
        id={FORMULARIO}
        ref={caixa}
        tabIndex={-1}
        data-foco-inicial
        className="space-y-4 text-sm outline-none"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar();
        }}
      >
        {g.temArquivo && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-44 break-words">Abra o papel e preencha como está escrito nele.</p>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void verOPapel(g.id)}>
              Ver o papel
            </Button>
          </div>
        )}
        <CampoDoOrgao id="fiscal-orgao" orgao={f.orgao} nome={f.orgaoNome} erro={erro.orgaoNome} aoMudar={({ orgao, orgaoNome }) => orgao && mudar({ orgao, orgaoNome })} />
        {!visita && <Escolhas legenda="O que é" opcoes={TIPOS_DO_CASO} valor={f.tipo} aoMudar={(tipo) => mudar({ tipo })} />}
        <Campo id="fiscal-assunto" rotulo={visita ? 'O que ele pediu' : 'O que ele aponta'} dica="Em poucas palavras, sem nome de cliente.">
          <Input id="fiscal-assunto" value={f.assunto} maxLength={LETRAS.assunto} autoComplete="off" onChange={(e) => mudar({ assunto: e.target.value })} {...ligado('fiscal-assunto', { dica: true })} />
        </Campo>
        {!visita && (
          <>
            <Campo id="fiscal-numero" rotulo="Número do papel">
              <Input id="fiscal-numero" value={f.numero} maxLength={LETRAS.numero} autoComplete="off" onChange={(e) => mudar({ numero: e.target.value })} />
            </Campo>
            <CampoDoDia id="fiscal-recebido" rotulo="A loja recebeu em" valor={f.recebidoDia} aoMudar={(recebidoDia) => mudar({ recebidoDia })} de={primeiroDia(hoje)} ate={hoje} erro={erro.recebidoDia} />
            <Campo id="fiscal-hora" rotulo="A que horas" dica="Se souber. Quando o prazo é em horas, ela muda a conta.">
              <Input id="fiscal-hora" type="time" className="max-w-40" value={f.recebidoHora} onChange={(e) => mudar({ recebidoHora: e.target.value })} {...ligado('fiscal-hora', { dica: true })} />
            </Campo>
            {f.orgao === 'trabalho' && (
              <CampoDoDia
                id="fiscal-caixa"
                rotulo="Entrou na caixa do Ministério em"
                valor={f.caixaDia}
                aoMudar={(caixaDia) => mudar({ caixaDia })}
                de={primeiroDia(hoje)}
                ate={hoje}
                dica="Só se ele veio pela caixa eletrônica do Ministério do Trabalho. O aviso vale como lido em 15 dias, mesmo fechado."
                erro={erro.caixaDia}
              />
            )}
            <CamposDoPrazo
              id="fiscal-prazo"
              prazo={f}
              aoMudar={mudar}
              erro={erro}
              hoje={hoje}
              desde={f.recebidoDia}
              semPrazo="Fica sem data. Pergunte a quem responde quanto tempo a loja tem."
            />
            {f.tipo === 'auto' && (
              <Campo id="fiscal-multa" rotulo="Valor da multa" dica="Se estiver escrito.">
                <InputMoeda id="fiscal-multa" value={f.multa} onChange={(multa) => mudar({ multa })} descritoPor="fiscal-multa-dica" />
              </Campo>
            )}
            <Campo id="fiscal-responde" rotulo="Quem responde" dica="Os dias de folga antes do último dia mudam com quem responde.">
              <Select id="fiscal-responde" value={f.responde} onChange={(e) => mudar({ responde: e.target.value as Responde })} {...ligado('fiscal-responde', { dica: true })}>
                {RESPONDEM.map((r) => (
                  <option key={r.v} value={r.v}>
                    {r.rotulo}
                  </option>
                ))}
              </Select>
            </Campo>
            <p className={`text-xs ${texto2}`}>Vale o que está escrito no papel. O que você não sabe, deixe como está.</p>
          </>
        )}
        <RecadoDoErro erro={envio.erro} />
      </form>
    </Gaveta>
  );
}
