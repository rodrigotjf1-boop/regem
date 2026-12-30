'use client';

import { useId, useState } from 'react';
import { apiAcidentes, type NaFicha } from '@/lib/api-saude-acidentes';
import { LIMITES_DO_CASO, NAO_ESCREVA, type RespostasDaFicha } from '@/lib/saude-acidentes';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { umaLinha } from '../acao-nova';
import { CampoDeTexto, useOQueNaoCabe } from '../campo-de-texto';
import { Dica } from '../pecas';
import type { PropsNoCaso } from './comum';

// A FICHA DO ACIDENTE: o que houve no lugar. As perguntas da noite vêm só com o que falta; "Mudar a ficha" abre tudo. Só o que a pessoa mexeu
// vai ao servidor, e a resposta que ela apagou some.

type Campo = 'dia' | 'hora' | 'fazia' | 'onde' | 'viu' | 'parte' | 'atendida';
const TODOS: readonly Campo[] = ['dia', 'hora', 'fazia', 'onde', 'viu', 'parte', 'atendida'];
/** O que cada linha de "O que fazer agora" pergunta. */
const DA_LINHA: Record<string, readonly Campo[]> = { perguntas: ['hora', 'fazia', 'onde', 'viu'], completar: ['parte', 'atendida'] };

const EM_LINHA = ['fazia', 'onde', 'viu'] as const;
type Preenchida = Record<Exclude<Campo, 'atendida'> | 'atendidaOnde' | 'atendidaHora', string> & { atendida: '' | 'sim' | 'nao' };
const naTela = (r: RespostasDaFicha): Preenchida => ({
  dia: r.dia, hora: r.hora ?? '', fazia: r.fazia ?? '', onde: r.onde ?? '', viu: r.viu ?? '', parte: r.parte ?? '',
  atendida: r.atendida === null ? '' : r.atendida ? 'sim' : 'nao', atendidaOnde: r.atendidaOnde ?? '', atendidaHora: r.atendidaHora ?? '',
});

/** Só o que mudou. O campo esvaziado apaga a resposta; onde e quando a pessoa foi atendida só valem com o "sim". */
function oQueMudou(v: Preenchida, r: RespostasDaFicha): NaFicha {
  const novas: NaFicha = {};
  if (v.dia !== r.dia) novas.dia = v.dia;
  if ((v.hora || null) !== r.hora) novas.hora = v.hora || null;
  for (const k of EM_LINHA) if ((umaLinha(v[k]) || null) !== r[k]) novas[k] = umaLinha(v[k]) || null;
  if ((v.parte || null) !== r.parte) novas.parte = v.parte || null;
  const atendida = v.atendida === '' ? null : v.atendida === 'sim';
  if (atendida !== r.atendida) novas.atendida = atendida;
  if (atendida) {
    if ((umaLinha(v.atendidaOnde) || null) !== r.atendidaOnde) novas.atendidaOnde = umaLinha(v.atendidaOnde) || null;
    if ((v.atendidaHora || null) !== r.atendidaHora) novas.atendidaHora = v.atendidaHora || null;
  }
  return novas;
}
const curto = (t: string): boolean => umaLinha(t).length === 1;

function CampoDaHora({ id, rotulo, valor, aoMudar, foco = false }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; foco?: boolean }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type="time" value={valor} onChange={(e) => aoMudar(e.target.value)} className="max-w-40" {...(foco ? { 'data-foco-inicial': true } : {})} />
    </div>
  );
}

export function DialogoDaFicha({ c, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const id = useId();
  const envio = useEnvio();
  const naoCabe = useOQueNaoCabe();
  const r = c.respostas;
  const [v, setV] = useState<Preenchida>(() => naTela(r));
  // Das perguntas de uma linha, só as que ainda não têm resposta: é o que ela diz que falta.
  const daLinha = linha ? DA_LINHA[linha.chave]?.filter((k) => r[k] === null) : undefined;
  const campos = daLinha?.length ? daLinha : TODOS;
  const tem = (k: Campo) => campos.includes(k);
  const mudar = (k: keyof Preenchida) => (valor: string) => {
    naoCabe.limpar(k);
    setV((a) => ({ ...a, [k]: valor }));
  };
  const texto = (k: 'fazia' | 'onde' | 'viu' | 'atendidaOnde') => ({ id: `${id}-${k}`, valor: v[k], maximo: LIMITES_DO_CASO[k], naoCabem: naoCabe.em(k), erro: curto(v[k]) ? 'Escreva um pouco mais.' : undefined, aoMudar: mudar(k), foco: campos[0] === k });

  const oDia = { rotulo: 'O dia', min: c.dialogos.ficha.de, max: c.dialogos.ficha.ate };
  const novas = oQueMudou(v, r);
  const pronto = Object.keys(novas).length > 0 && diaCabe(oDia, v.dia) && !EM_LINHA.some((k) => curto(v[k])) && !(v.atendida === 'sim' && curto(v.atendidaOnde));
  const enviar = () => {
    if (!pronto) return;
    const corpo = { ...novas, versao: c.versao };
    void envio.mandar(corpo, () => apiAcidentes.ficha(c.id, corpo), aoGravar, (e) => naoCabe.daRecusa(e) || aoErro(e));
  };
  return (
    <QuadroDoEnvio titulo={daLinha?.length ? linha!.titulo : 'A ficha'} confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {tem('dia') && <CampoDoDia id={`${id}-dia`} campo={oDia} valor={v.dia} aoMudar={mudar('dia')} foco />}
      {tem('hora') && <CampoDaHora id={`${id}-hora`} rotulo="A que horas foi" valor={v.hora} aoMudar={mudar('hora')} foco={campos[0] === 'hora'} />}
      {tem('fazia') && <CampoDeTexto rotulo="O que a pessoa fazia" dica="Por exemplo: tirava o cesto do óleo." linhas={2} {...texto('fazia')} />}
      {tem('onde') && <CampoDeTexto rotulo="Onde foi" dica="Por exemplo: na cozinha, na fritadeira nova." {...texto('onde')} />}
      {tem('viu') && <CampoDeTexto rotulo="Quem viu" dica="Se ninguém viu, escreva: ninguém." {...texto('viu')} />}
      {tem('parte') && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-parte`}>Parte do corpo</Label>
          <Select id={`${id}-parte`} value={v.parte} onChange={(e) => mudar('parte')(e.target.value)} {...(campos[0] === 'parte' ? { 'data-foco-inicial': true } : {})}>
            <option value="">Ainda não sei</option>
            {c.dialogos.ficha.partes.map((p) => (
              <option key={p.valor} value={p.valor}>
                {p.texto}
              </option>
            ))}
          </Select>
        </div>
      )}
      {tem('atendida') && (
        <Escolhas
          legenda="Foi atendida por um médico ou num posto de saúde?"
          opcoes={[{ v: 'sim', rotulo: 'Foi' }, { v: 'nao', rotulo: 'Não foi' }]}
          valor={v.atendida}
          aoMudar={mudar('atendida')}
        />
      )}
      {tem('atendida') && v.atendida === 'sim' && (
        <>
          <CampoDeTexto rotulo="Onde foi atendida (opcional)" dica="Só o lugar. Por exemplo: na UPA." {...texto('atendidaOnde')} />
          <CampoDaHora id={`${id}-atendida-hora`} rotulo="A que horas foi atendida (opcional)" valor={v.atendidaHora} aoMudar={mudar('atendidaHora')} />
        </>
      )}
      <Dica>{NAO_ESCREVA}</Dica>
    </QuadroDoEnvio>
  );
}
