'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { QUEM_ENSINOU, type Treino } from '@/lib/saude-trabalho';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { CampoDaFoto, comAFoto, DeQuem, Dica, type PropsDoDialogo } from './pecas';

// REGISTRAR O TREINO que alguém ensinou: o dia e quem ensinou, com a foto da lista assinada se houver. Quem diz que fez é a pessoa, no
// celular dela; no ajuste "assina no papel", é a foto. A loja não assina por ninguém.

export function DialogoDoTreino({ g, d, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio();
  const { de, ate, treinos } = d.treino;
  const doBotao = treinos.find((t) => t.treino === alvo);
  // Sem o treino do botão, é um que a função não pede e a pessoa fez: começa pelo primeiro que ainda não está na gaveta.
  const [treino, setTreino] = useState<Treino>((doBotao ?? treinos.find((t) => !g.treinos.some((l) => l.chave === `treino:${t.treino}`)) ?? treinos[0]).treino);
  const [dia, setDia] = useState(ate);
  const [ensinou, setEnsinou] = useState('');
  const [foto, setFoto] = useState<File | null>(null);
  const campo = { rotulo: 'Dia do treino', min: de, max: ate };
  const nome = ensinou.trim();
  const nomeRuim = nome !== '' && !QUEM_ENSINOU.test(nome);
  const pronto = diaCabe(campo, dia) && nome !== '' && !nomeRuim;

  const enviar = () => {
    if (!pronto) return;
    const oQue = { treino, dia, ensinou: nome, versao: g.versao };
    void envio.mandar(oQue, (pedido) => apiSaude.treino(g.id, { ...oQue, pedido }).then((r) => comAFoto(g.id, d.confirma, r, foto)), ({ r, aviso }) => aoGravar(r, aviso), aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Registrar o treino" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem g={g}>{doBotao && `${doBotao.nome}.`}</DeQuem>
      {!doBotao && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-treino`}>Que treino</Label>
          <Select id={`${id}-treino`} value={treino} onChange={(e) => setTreino(e.target.value as Treino)} data-foco-inicial>
            {treinos.map((t) => (
              <option key={t.treino} value={t.treino}>
                {t.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} foco={!!doBotao} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-ensinou`}>Quem ensinou</Label>
        <Input
          id={`${id}-ensinou`}
          value={ensinou}
          onChange={(e) => setEnsinou(e.target.value)}
          maxLength={60}
          autoComplete="off"
          aria-invalid={nomeRuim || undefined}
          aria-describedby={nomeRuim ? `${id}-ensinou-erro` : undefined}
        />
        {nomeRuim && (
          <p id={`${id}-ensinou-erro`} role="alert" className="break-words text-xs font-semibold text-destructive">
            Só o nome de quem ensinou, com letras.
          </p>
        )}
      </div>
      <CampoDaFoto id={`${id}-foto`} rotulo={d.confirma === 'papel' ? 'Foto da lista assinada' : 'Foto da lista assinada (opcional)'} foto={foto} aoEscolher={setFoto} desligado={envio.enviando} />
      <Dica>
        {d.confirma === 'papel'
          ? 'É a foto da lista assinada que confirma. Sem ela agora, o treino fica esperando a foto. Eu não assino por ninguém.'
          : `${g.nome} confirma no celular que fez. Eu não assino por ninguém.`}
      </Dica>
    </QuadroDoEnvio>
  );
}
