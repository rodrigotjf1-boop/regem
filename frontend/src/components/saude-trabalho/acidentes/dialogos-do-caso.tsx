'use client';

import { useId, useState } from 'react';
import { apiAcidentes } from '@/lib/api-saude-acidentes';
import { ehNumeroDaComunicacao, type ComOEquipamento, type PapelMandado, type Recado } from '@/lib/saude-acidentes';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { AcaoNova } from '../acao-nova';
import { CampoDeTexto } from '../campo-de-texto';
import { Confirmar } from '../confirmar';
import { CampoDaFoto, Dica } from '../pecas';
import { TextoPronto } from '../texto-pronto';
import { NO_PONTO, type PropsNoCaso } from './comum';

// OS DIÁLOGOS CURTOS DO CASO: se estava com o equipamento, a foto do lugar, os dias parados que estão no ponto, o número da comunicação, a
// cópia do que foi ao contador e os textos prontos. Nenhum pergunta o que o médico disse.

/** Uma escolha com a linha pequena que a explica. */
function Opcoes({ legenda, opcoes, valor, aoMudar }: { legenda: string; opcoes: readonly { valor: string; titulo: string; sub: string }[]; valor: string | null; aoMudar: (v: string) => void }) {
  const id = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-semibold">{legenda}</legend>
      {opcoes.map((o, i) => (
        <label
          key={o.valor}
          htmlFor={`${id}-${i}`}
          className={cn('flex min-h-11 cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-sm', valor === o.valor ? 'border-primary bg-primary/10' : 'border-input bg-card')}
        >
          <input id={`${id}-${i}`} type="radio" name={id} checked={valor === o.valor} onChange={() => aoMudar(o.valor)} className="mt-1 h-4 w-4 flex-none accent-[hsl(var(--primary))]" />
          <span className="min-w-0">
            <span className="block break-words font-semibold">{o.titulo}</span>
            {o.sub && <span className={`block break-words text-xs ${texto2}`}>{o.sub}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** "Estava com a luva?", com o equipamento que a função da pessoa pede. */
export function DialogoDoEquipamento({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const { titulo, opcoes, dica } = c.dialogos.equipamento;
  const envio = useEnvio();
  const [dito, setDito] = useState<string | null>(c.respostas.equipamento);
  const pronto = dito !== null && dito !== c.respostas.equipamento;
  const enviar = () => {
    if (!pronto) return;
    const corpo = { equipamento: dito as ComOEquipamento, versao: c.versao };
    void envio.mandar(corpo, () => apiAcidentes.ficha(c.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={titulo} confirmar="Guardar" pronto={pronto} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Opcoes legenda="A resposta" opcoes={opcoes} valor={dito} aoMudar={setDito} />
      <Dica>{dica}</Dica>
    </QuadroDoEnvio>
  );
}

export function DialogoDaFoto({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const id = useId();
  const envio = useEnvio();
  const [foto, setFoto] = useState<File | null>(null);
  const enviar = () => foto && void envio.mandar({ foto: [foto.name, foto.size, foto.lastModified] }, () => apiAcidentes.mandarFoto(c.id, foto), aoGravar, aoErro);
  return (
    <QuadroDoEnvio titulo="Uma foto do lugar" confirmar="Guardar" pronto={!!foto} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <CampoDaFoto id={`${id}-foto`} rotulo="A foto" foto={foto} aoEscolher={setFoto} desligado={envio.enviando} soFoto />
      <Dica>Sem a pessoa na foto. Ela fica só nesta ficha, e não vai ao contador.</Dica>
    </QuadroDoEnvio>
  );
}

export function TirarFoto({ c, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const envio = useEnvio();
  const foto = c.ficha.fotos.find((f) => f.id === alvo);
  const enviar = () => alvo && void envio.mandar({ foto: alvo }, () => apiAcidentes.tirarFoto(c.id, alvo), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Apagar esta foto?"
      botao="Apagar"
      oQue={{ titulo: 'Foto do lugar', texto: foto?.sub }}
      dica="Ela sai de vez, e não dá para trazer de volta. Quem apagou e quando ficam na Auditoria."
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}

/** A escolha de não ligar nenhum afastamento a este acidente. */
const NENHUM = 'nenhum';
/** O afastamento é o do ponto: aqui só se diz qual deles é o deste acidente. */
export function DialogoDoAfastamento({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const envio = useEnvio();
  const de = c.respostas.afastamento;
  const [dito, setDito] = useState<string | null>(de);
  const novo = dito === NENHUM ? null : dito;
  const pronto = dito !== null && novo !== de;
  const enviar = () => {
    if (!pronto) return;
    const corpo = { afastamento: novo, versao: c.versao };
    void envio.mandar(corpo, () => apiAcidentes.afastamento(c.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Os dias parados" confirmar="Guardar" pronto={pronto} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Opcoes
        legenda="Quais são deste acidente"
        opcoes={[
          ...c.dialogos.afastamento.map((a) => ({ valor: a.id, titulo: a.texto, sub: '' })),
          { valor: NENHUM, titulo: 'Nenhum destes', sub: 'O que está no ponto continua lá.' },
        ]}
        valor={dito}
        aoMudar={setDito}
      />
      <Dica>
        Os dias são os que estão em <LinkDoRegem onde={NO_PONTO} />. Se mudarem lá, mudam aqui.
      </Dica>
    </QuadroDoEnvio>
  );
}

/** O número que o contador devolveu: é ele que fecha o caso. */
export function DialogoDoNumero({ c, voltarPara, aoFechar, aoGravar, aoErro, aoAbrir }: PropsNoCaso) {
  const id = useId();
  const envio = useEnvio();
  const { numero: ja, numeroEm } = c.respostas;
  const { de, ate } = c.dialogos.numero;
  const [numero, setNumero] = useState(ja ?? '');
  const [dia, setDia] = useState(numeroEm ?? ate);
  const campo = { rotulo: 'Dia em que saiu', min: de, max: ate };
  const limpo = numero.trim();
  const ruim = limpo !== '' && !ehNumeroDaComunicacao(limpo);
  const pronto = limpo !== '' && !ruim && diaCabe(campo, dia) && (limpo !== ja || dia !== numeroEm);
  const enviar = () => {
    if (!pronto) return;
    const corpo = { numero: limpo, dia, versao: c.versao };
    void envio.mandar(corpo, () => apiAcidentes.numero(c.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="O número da comunicação" confirmar="Guardar" pronto={pronto} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <CampoDeTexto
        id={`${id}-numero`}
        rotulo="O número"
        dica="Como o contador mandou. Pode ter ponto, barra e traço."
        valor={numero}
        maximo={40}
        erro={ruim ? 'Confira: são de 4 a 40 letras e números, como o contador mandou.' : undefined}
        aoMudar={setNumero}
        foco
      />
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} />
      <Dica>Com ele eu paro de cobrar e preparo as duas cópias.</Dica>
      {ja && (
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={envio.enviando} onClick={() => aoAbrir('desfazer_numero')}>
          Anotei errado, tirar o número
        </Button>
      )}
    </QuadroDoEnvio>
  );
}

export function DesfazerNumero({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const envio = useEnvio();
  const { numero } = c.respostas;
  const enviar = () => void envio.mandar({ numero }, () => apiAcidentes.desfazerNumero(c.id), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Tirar o número?"
      botao="Tirar o número"
      oQue={{ titulo: 'Número da comunicação', texto: numero ?? undefined }}
      dica="Sem o número, o caso volta a pedir a comunicação. Quem tirou e quando ficam na Auditoria."
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}

export function DesfazerCaso({ c, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const envio = useEnvio();
  const enviar = () => void envio.mandar({ caso: c.id }, () => apiAcidentes.desfazer(c.id), aoGravar, aoErro);
  return (
    <Confirmar
      titulo="Tirar este caso da lista?"
      botao="Abri errado"
      oQue={{ titulo: c.nome, texto: c.ficha.dados.find((d) => d.rotulo === 'Quando')?.valor }}
      dica={`Só se a ficha foi aberta por engano. ${c.papeis.length ? 'O contador recebe o aviso de que não precisa comunicar. ' : ''}Quem tirou e quando ficam na Auditoria.`}
      envio={envio}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    />
  );
}

/** O que o contador recebeu, letra por letra. */
export function CopiaDoPapel({ c, alvo, voltarPara, aoFechar }: PropsNoCaso) {
  const { l, carregar } = useLeitura<PapelMandado>(() => apiAcidentes.papel(c.id, alvo ?? ''), 0, 'Não consegui abrir a cópia agora.');
  return (
    <Dialogo
      titulo="O que foi ao contador"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <div className="space-y-2 text-sm">
          <b className="block break-words">{l.v.titulo}</b>
          <p className="whitespace-pre-wrap break-words rounded-md bg-secondary px-3 py-2">{l.v.texto}</p>
        </div>
      )}
    </Dialogo>
  );
}

export function RecadoDoCaso({ c, alvo, voltarPara, aoFechar }: PropsNoCaso) {
  const r = c.dialogos.recados[alvo as Recado];
  return r ? <TextoPronto titulo={r.titulo} texto={r.texto} voltarPara={voltarPara} aoFechar={aoFechar} /> : null;
}

/** A ação que o acidente mostrou que falta: entra na lista da loja, já com o texto escrito. */
export function AcaoDoCaso({ c, alvo, voltarPara, aoFechar, aoGravar, aoErro }: PropsNoCaso) {
  const { causa } = c.dialogos;
  return (
    causa && (
      <AcaoNova
        loja={c.loja.id}
        inicial={alvo ?? ''}
        janela={causa}
        pessoas={causa.pessoas}
        voltarPara={voltarPara}
        aoFechar={aoFechar}
        aoGravar={(r) => aoGravar({ feito: r.feito })}
        aoErro={aoErro}
      />
    )
  );
}
