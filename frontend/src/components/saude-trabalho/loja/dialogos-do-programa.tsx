'use client';

import { useId, useState } from 'react';
import { apiLoja } from '@/lib/api-saude-loja';
import { SAUDE_MENTAL, type DisseDaSaudeMental } from '@/lib/saude-loja';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { AcaoNova } from '../acao-nova';
import { Confirmar } from '../confirmar';
import { CampoDaFoto, Dica } from '../pecas';
import type { PropsNaLoja } from './comum';

// O PROGRAMA DE RISCOS E AS AÇÕES DELE. Quem avalia o risco é um técnico, olhando a cozinha: aqui se anota o dia do papel, se ele já traz a
// parte da saúde mental, e o que ele pediu para fazer, com quem cuida e até quando.

/** "Já foi revisto": o dia do papel novo. Com um programa já guardado em Vencimentos, o arquivo é obrigatório, porque entra no lugar dele. */
export function DialogoDoPrograma({ l, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const envio = useEnvio();
  const [feitoEm, setFeitoEm] = useState('');
  const [saudeMental, setSaudeMental] = useState<DisseDaSaudeMental | ''>('');
  const [papel, setPapel] = useState<File | null>(null);
  const campo = { rotulo: 'Dia em que ele foi feito', min: d.revisto.de, max: d.revisto.ate };
  const pronto = diaCabe(campo, feitoEm) && !!saudeMental && (!d.revisto.pedeArquivo || !!papel);
  const enviar = () => {
    if (!pronto || !saudeMental) return;
    const oQue = { feitoEm, saudeMental, versao: l.versao };
    void envio.mandar({ ...oQue, papel: papel && [papel.name, papel.size] }, (pedido) => apiLoja.programa(l.loja.id, { ...oQue, pedido }, papel), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="O programa de riscos" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">
        <b>{l.loja.nome}</b>. O dia está no próprio papel.
      </p>
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={feitoEm} aoMudar={setFeitoEm} foco />
      <Escolhas legenda="A parte da saúde mental" opcoes={SAUDE_MENTAL} valor={saudeMental} aoMudar={setSaudeMental} />
      <CampoDaFoto
        id={`${id}-papel`}
        rotulo={d.revisto.pedeArquivo ? 'Foto ou PDF do programa' : 'Foto ou PDF do programa (opcional)'}
        foto={papel}
        aoEscolher={setPapel}
        desligado={envio.enviando}
      />
      <Dica>{d.revisto.pedeArquivo ? 'O papel entra em Vencimentos no lugar do anterior.' : 'Com o arquivo, o papel fica em Vencimentos, com o dia em que vence.'}</Dica>
    </QuadroDoEnvio>
  );
}

export function DesfazerPrograma({ l, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const envio = useEnvio();
  const enviar = () => alvo && void envio.mandar({ programa: alvo }, () => apiLoja.desfazerPrograma(l.loja.id, alvo), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Desfazer esta anotação?"
      botao="Desfazer"
      oQue={{ titulo: 'Programa de riscos', texto: l.itens.find((x) => x.chave === 'programa')?.sub }}
      dica="O dia sai da conta, e volta a valer o que estava antes. O papel continua em Vencimentos. Quem desfez e quando ficam na Auditoria."
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}

/** Uma ação que o programa pediu, com dono e data. */
export function DialogoDaAcaoNova({ l, d, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  return <AcaoNova loja={l.loja.id} janela={d.acao} pessoas={d.pessoas} voltarPara={voltarPara} aoFechar={aoFechar} aoGravar={aoGravar} aoErro={aoErro} />;
}

/** "Já foi feita?", com o dia e a foto de como ficou. */
export function DialogoDaAcaoFeita({ l, d, alvo, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const id = useId();
  const envio = useEnvio();
  const [dia, setDia] = useState(d.acaoFeita.ate);
  const [foto, setFoto] = useState<File | null>(null);
  const campo = { rotulo: 'Quando', min: d.acaoFeita.de, max: d.acaoFeita.ate };
  const pronto = diaCabe(campo, dia);
  const enviar = () => {
    if (!pronto || !alvo) return;
    void envio.mandar({ alvo, dia, foto: foto && [foto.name, foto.size] }, () => apiLoja.acaoFeita(l.loja.id, alvo, dia, foto), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Já foi feita?" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {linha && (
        <p className="break-words">
          <b>{linha.titulo}</b>. {linha.texto}.
        </p>
      )}
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} foco />
      <CampoDaFoto id={`${id}-foto`} rotulo="Foto de como ficou (opcional)" foto={foto} aoEscolher={setFoto} desligado={envio.enviando} soFoto />
    </QuadroDoEnvio>
  );
}

export function TirarAcao({ l, alvo, linha, voltarPara, aoFechar, aoGravar, aoErro }: PropsNaLoja) {
  const envio = useEnvio();
  const enviar = () => alvo && void envio.mandar({ acao: alvo }, () => apiLoja.tirarAcao(l.loja.id, alvo), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Tirar esta ação?"
      botao="Tirar"
      oQue={linha}
      dica="Ela sai da lista. Quem tirou e quando ficam na Auditoria."
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}
