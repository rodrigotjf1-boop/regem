'use client';

import { useId, useState } from 'react';
import { fotoNaTela } from '@/lib/api-cozinha';
import { apiLoja } from '@/lib/api-saude-loja';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { LIMITES_DA_LOJA } from '@/lib/saude-loja';
import { MAQUINAS, QUEM_ENSINOU, type Treino } from '@/lib/saude-trabalho';
import { Marca } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { CampoDeTexto } from '../campo-de-texto';
import { Confirmar } from '../confirmar';
import { CampoDaFoto, comAFoto, Dica } from '../pecas';
import type { PropsNaLoja } from './comum';

// O DIA A DIA DA LOJA: o treino de quem usa a máquina, quem entrou na câmara fria, o texto que promete pressa e a foto da saída livre. O
// Regem não libera máquina nem tira nada do ar: ele anota, avisa e espera quem decide.

/** O mesmo treino da gaveta da pessoa, aberto pela máquina: aqui se escolhe quem fez. `alvo`: "moedor/<pessoa>", com a pessoa ou sem ela. */
export function DialogoDoTreinoDaMaquina({ d, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const envio = useEnvio();
  const [treino, dela] = (alvo ?? '/').split('/') as [Treino, string];
  const pessoas = d.pessoas.filter((x) => x.anota);
  const [quem, setQuem] = useState(pessoas.some((x) => x.id === dela) ? dela : '');
  const [dia, setDia] = useState(d.acaoFeita.ate);
  const [ensinou, setEnsinou] = useState('');
  const [foto, setFoto] = useState<File | null>(null);
  const pessoa = pessoas.find((x) => x.id === quem);
  const campo = { rotulo: 'Dia do treino', min: pessoa?.de ?? d.acaoFeita.de, max: d.acaoFeita.ate };
  const nome = ensinou.trim();
  const nomeRuim = nome !== '' && !QUEM_ENSINOU.test(nome);
  const pronto = !!pessoa && diaCabe(campo, dia) && nome !== '' && !nomeRuim;
  const enviar = () => {
    if (!pronto || !pessoa) return;
    const oQue = { treino, dia, ensinou: nome, versao: pessoa.versao };
    void envio.mandar(
      { ...oQue, quem },
      (pedido) => apiSaude.treino(quem, { ...oQue, pedido }).then((r) => comAFoto(quem, d.confirma, r, foto)),
      ({ r, aviso }) => aoGravar({ feito: r.feito }, aviso),
      aoErro,
    );
  };
  return (
    <QuadroDoEnvio titulo="Registrar o treino" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">
        <b>{MAQUINAS.find((m) => m.maquina === treino)?.nome ?? 'A máquina'}</b>. O treino é antes de usar.
      </p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-quem`}>Quem fez</Label>
        <Select id={`${id}-quem`} value={quem} onChange={(e) => setQuem(e.target.value)} data-foco-inicial>
          <option value="">Escolha a pessoa</option>
          {pessoas.map((x) => (
            <option key={x.id} value={x.id}>
              {x.nome}
            </option>
          ))}
        </Select>
      </div>
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} />
      <CampoDeTexto id={`${id}-ensinou`} rotulo="Quem ensinou" valor={ensinou} maximo={60} erro={nomeRuim ? 'Só o nome de quem ensinou, com letras.' : undefined} aoMudar={setEnsinou} />
      <CampoDaFoto id={`${id}-foto`} rotulo={d.confirma === 'papel' ? 'Foto da lista assinada' : 'Foto da lista assinada (opcional)'} foto={foto} aoEscolher={setFoto} desligado={envio.enviando} />
      <Dica>
        {d.confirma === 'papel'
          ? 'É a foto da lista assinada que confirma. Sem ela agora, o treino fica esperando a foto. Eu não assino por ninguém.'
          : `${pessoa?.nome ?? 'A pessoa'} confirma no celular que fez. Eu não assino por ninguém.`}
      </Dica>
    </QuadroDoEnvio>
  );
}

/** Quem entrou, e a que horas. Sem a hora, é agora. */
export function EntraramNaCamara({ l, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const envio = useEnvio();
  const [quem, setQuem] = useState<string[]>([]);
  const [hora, setHora] = useState('');
  const demais = quem.length > LIMITES_DA_LOJA.naCamara;
  const pronto = quem.length > 0 && !demais;
  const enviar = () => {
    if (!pronto) return;
    const oQue = { quem, ...(hora ? { hora } : {}) };
    void envio.mandar(oQue, (pedido) => apiLoja.entraram(l.loja.id, { ...oQue, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Quem entrou na câmara?" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">Quem</legend>
        {d.pessoas.map((x) => (
          <Marca key={x.id} id={`${id}-${x.id}`} marcada={quem.includes(x.id)} aoMudar={(v) => setQuem((a) => (v ? [...a, x.id] : a.filter((y) => y !== x.id)))}>
            {x.nome}
          </Marca>
        ))}
        {demais && (
          <p role="alert" className="text-xs font-semibold text-destructive">
            Até {LIMITES_DA_LOJA.naCamara} pessoas por vez.
          </p>
        )}
      </fieldset>
      <div className="space-y-1">
        <Label htmlFor={`${id}-hora`}>A que horas (opcional)</Label>
        <Input id={`${id}-hora`} type="time" value={hora} onChange={(e) => setHora(e.target.value)} aria-describedby={`${id}-hora-dica`} className="max-w-40" />
        <p id={`${id}-hora-dica`} className="text-xs text-secondary-foreground">
          Sem a hora, é agora. Vale das últimas 4 horas.
        </p>
      </div>
      <Dica>Depois de 1 hora e 40 lá dentro, são 20 minutos de pausa, que contam como trabalho.</Dica>
    </QuadroDoEnvio>
  );
}

/** Só o presidente. O texto não vai ao ar daqui: quem o escreveu publica no lugar de sempre, e desta vez ele passa. */
export function LiberarTexto({ l, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const envio = useEnvio();
  const parte = l.itens.flatMap((x) => x.gaveta.partes).find((p) => p.linhas.some((y) => y.chave === `texto:${alvo}`));
  const enviar = () => alvo && void envio.mandar({ texto: alvo }, () => apiLoja.decidirTexto(l.loja.id, alvo, 'publicou'), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Publicar assim mesmo?"
      botao="Publicar assim mesmo"
      oQue={parte?.frase ? { titulo: `"${parte.frase.texto}"`, texto: parte.frase.sub } : null}
      dica={`${parte?.dica ?? ''} Se você liberar, a sua decisão fica na Auditoria, e o texto pode ser publicado no lugar em que foi escrito.`.trim()}
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}

/** A foto que alguém tirou ao concluir a tarefa da saída. `alvo`: o endereço dela. */
export function FotoDaSaida({ l, alvo, voltarPara, aoFechar }: PropsNaLoja) {
  const [falhou, setFalhou] = useState(false);
  const quando = l.itens.find((x) => x.chave === 'saida')?.sub ?? '';
  return (
    <Dialogo
      titulo="A saída livre"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      largura="lg"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        {falhou || !alvo ? (
          <Faixa tom="warn" aoVivo titulo="Não consegui abrir a foto agora">
            Ela continua na tarefa do dia, no menu Tarefas.
          </Faixa>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- o endereço é o do armazém de fotos, ou o do servidor da loja
          <img src={fotoNaTela(alvo)} alt="Foto da saída livre" className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-md" onError={() => setFalhou(true)} />
        )}
        {quando && <p className="break-words">{quando}.</p>}
      </div>
    </Dialogo>
  );
}
