'use client';

import { useId, useRef, useState } from 'react';
import { Escolhas } from '@/components/delivery/avaliacoes/dialogos-da-resposta';
import { Campo, CampoDoDia, DiaEHora, ligado } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO, Marca } from '@/components/financeiro/contas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { GavetaDeEditar } from '@/components/saude-trabalho/gaveta-de-editar';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { handleApiError } from '@/lib/api';
import { apiRegistro } from '@/lib/api-registro';
import { corpoDaAnotacao, faltaNaAnotacao, LUGARES_DA_ANOTADA, type AnotacaoAberta, type Anotada, type TelaDoRegistro } from '@/lib/registro-do-mes';
import { toast } from '@/lib/toast';

// ANOTAR UMA RECLAMAÇÃO que chegou por fora do Regem (Reclame Aqui, consumidor.gov.br, balcão, telefone), e mudar a que já está na lista. O que se
// escreve vai para a lista do mês, que pode ir para o fiscal: o servidor recusa nome, telefone e link, com a frase que diz o que tirar.

type Tela = Pick<TelaDoRegistro, 'hoje' | 'anotaDesde' | 'letras' | 'lojas'>;

export function EscreverAReclamacao({
  t,
  a,
  voltarPara,
  aoFechar,
  aoGravar,
  aoMudar,
}: {
  t: Tela;
  /** A que já está na lista. Sem ela, é uma nova. */
  a?: Anotada;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (a: Anotada) => void;
  /** A que se via não vale mais: a de agora, ou nada quando ela saiu da lista. */
  aoMudar?: (a: Anotada | null, recado: string) => void;
}) {
  const id = useId();
  const envio = useEnvio();
  const [inicio] = useState<AnotacaoAberta>(() => ({
    lugar: a?.lugar ?? 'reclame_aqui',
    lojaId: a?.lojaId ?? (t.lojas.length === 1 ? t.lojas[0].id : ''),
    dia: a?.dia ?? '',
    hora: a?.hora ?? '',
    oQue: a?.oQue ?? '',
    feito: a?.feito ?? '',
    pronta: !!a?.resolvida,
    resolvida: a?.resolvida ?? t.hoje,
  }));
  const [v, setV] = useState(inicio);
  /** Só depois do toque: ninguém começa a escrever vendo tudo em vermelho. */
  const [tentou, setTentou] = useState(false);
  const corpo = useRef<HTMLDivElement>(null);
  const mudar = (muda: Partial<AnotacaoAberta>) => {
    setV((antes) => ({ ...antes, ...muda }));
    envio.setErro('');
  };
  const falta = faltaNaAnotacao(v, t);
  const erroDe = (onde: keyof AnotacaoAberta) => (tentou && falta?.onde === onde ? falta.diz : undefined);

  const enviar = () => {
    if (falta) {
      setTentou(true);
      requestAnimationFrame(() => corpo.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const vai = corpoDaAnotacao(v);
    void envio.mandar(
      { ...vai, lojaId: v.lojaId, versao: a?.versao },
      (tentativa) => (a ? apiRegistro.mudar(a.id, { ...vai, versao: a.versao }) : apiRegistro.anotar({ ...vai, lojaId: v.lojaId, tentativa })),
      (nova) => {
        toast.success(a ? 'Reclamação mudada.' : 'Reclamação anotada. Ela já está na lista do mês.');
        aoGravar(nova);
      },
      (e) => {
        const agora = (e.details as { reclamacao?: Anotada } | undefined)?.reclamacao;
        if (!aoMudar || (!agora?.id && e.status !== 404)) return false;
        aoMudar(agora?.id ? agora : null, handleApiError(e, 'Esta reclamação mudou enquanto você escrevia.'));
        return true;
      },
    );
  };

  return (
    <GavetaDeEditar
      titulo={a ? 'Mudar a reclamação' : 'Anotar uma reclamação'}
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={JSON.stringify(v) === JSON.stringify(inicio) ? '' : a ? 'o que você mudou' : 'a reclamação que você escreveu'}
      pronto
      aoFechar={aoFechar}
      aoSalvar={enviar}
    >
      <div ref={corpo} className="space-y-4">
        <p className="break-words">A do cardápio, a do iFood, a da 99 e a do Google entram sozinhas. Anote aqui a que chegou por outro lugar.</p>
        <Escolhas legenda="Onde ela chegou" opcoes={LUGARES_DA_ANOTADA} valor={v.lugar} aoMudar={(lugar) => mudar({ lugar })} />
        {!a && t.lojas.length > 1 && (
          <Campo id={`${id}-loja`} rotulo="Loja" erro={erroDe('lojaId')}>
            <Select id={`${id}-loja`} value={v.lojaId} onChange={(e) => mudar({ lojaId: e.target.value })} {...ligado(`${id}-loja`, { erro: erroDe('lojaId') })}>
              <option value="">Escolha a loja</option>
              {t.lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </Select>
          </Campo>
        )}
        <DiaEHora id={`${id}-chegou`} legenda="Quando ela chegou" dia={v.dia} hora={v.hora} de={t.anotaDesde} ate={t.hoje} aoMudar={mudar} erro={erroDe('dia')} />
        <Campo id={`${id}-oque`} rotulo="O que aconteceu" dica="Sem o nome, o telefone nem o pedido do cliente: esta lista pode ir para o fiscal." erro={erroDe('oQue')}>
          <textarea
            id={`${id}-oque`}
            rows={2}
            maxLength={t.letras.oQue}
            className={AREA_DE_TEXTO}
            value={v.oQue}
            placeholder="O lanche chegou frio"
            onChange={(e) => mudar({ oQue: e.target.value })}
            {...ligado(`${id}-oque`, { dica: true, erro: erroDe('oQue') })}
          />
        </Campo>
        <Campo id={`${id}-feito`} rotulo="O que foi feito" dica="Deixe em branco se a loja ainda não respondeu." erro={erroDe('feito')}>
          <textarea
            id={`${id}-feito`}
            rows={3}
            maxLength={t.letras.feito}
            className={AREA_DE_TEXTO}
            value={v.feito}
            placeholder="A loja respondeu e refez o pedido"
            onChange={(e) => mudar({ feito: e.target.value })}
            {...ligado(`${id}-feito`, { dica: true, erro: erroDe('feito') })}
          />
        </Campo>
        <Marca id={`${id}-pronta`} marcada={v.pronta} aoMudar={(pronta) => mudar({ pronta })}>
          Já foi resolvida
        </Marca>
        {v.pronta && <CampoDoDia id={`${id}-resolvida`} rotulo="Em que dia" valor={v.resolvida} de={v.dia || t.anotaDesde} ate={t.hoje} aoMudar={(resolvida) => mudar({ resolvida })} erro={erroDe('resolvida')} />}
        <p className={`break-words text-xs ${texto2}`}>O registro guarda quem anotou e quem mudou.</p>
      </div>
    </GavetaDeEditar>
  );
}
