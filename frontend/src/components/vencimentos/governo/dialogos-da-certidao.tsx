'use client';

import { useId, useRef, useState } from 'react';
import { apiGoverno, type CertidaoAberta, type Dependencia, type DocumentoDaCertidao, type Modo } from '@/lib/api-governo';
import { diaBr, noMeio, nomeComLoja, plural } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, Marca } from '@/components/financeiro/contas/pecas';
import { somarDias } from '../partes';
import { Escolhas, Janela, useEnvio } from './pecas';

// AS AÇÕES DE UMA CERTIDÃO, cada uma numa janela (protótipo `mockups/regem-certidoes-e-caixas.html`, aba "Certidões"). O servidor confere
// tudo de novo na hora de gravar, com a versão da certidão que a pessoa viu.

export interface PropsDoDialogo {
  c: CertidaoAberta;
  aoFechar: () => void;
  /** A certidão como o servidor devolveu, ou `null` quando é só para ler de novo. */
  aoMudar: (c: CertidaoAberta | null) => void;
}

/** O combinado cabe em dois meses; mais que isso, o servidor recusa. */
const TIRANDO_ATE_DIAS = 60;
const MOTIVO_MINIMO = 3;

export function Tirando({ c, aoFechar, aoMudar }: PropsDoDialogo) {
  const id = useId();
  const envio = useEnvio(() => aoMudar(null));
  const [ate, setAte] = useState(c.andamentoAte ?? somarDias(c.hoje, 5));
  const limite = somarDias(c.hoje, TIRANDO_ATE_DIAS);
  const mandar = (dia: string | null, dito: string) =>
    void envio.mandar(
      () => apiGoverno.tirando(c.id, { versao: c.versao, ate: dia }),
      (r) => {
        toast.success(dito);
        aoMudar(r.certidao);
      },
    );
  return (
    <Janela
      titulo="Estou tirando"
      botao="Anotar"
      pronto={ate >= c.hoje && ate <= limite && ate !== c.andamentoAte}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => mandar(ate, 'Anotado. Se o PDF não chegar até a data, o Mister pergunta.')}
    >
      <p>
        O Regem anota que você está tirando a {noMeio(c.nome)} e continua contando até o PDF chegar.
      </p>
      <div className="space-y-1">
        <Label htmlFor={id}>Até quando</Label>
        <Input id={id} data-foco-inicial type="date" value={ate} min={c.hoje} max={limite} onChange={(e) => setAte(e.target.value)} className="max-w-52" />
      </div>
      {c.andamentoAte && (
        <Button type="button" variant="outline" size="sm" disabled={envio.enviando} onClick={() => mandar(null, 'Anotado: você não está mais tirando.')}>
          Não estou mais tirando
        </Button>
      )}
    </Janela>
  );
}

export function MudarOModo({ c, aoFechar, aoMudar }: PropsDoDialogo) {
  const envio = useEnvio(() => aoMudar(null));
  const [modo, setModo] = useState<Modo | ''>(c.modo ?? '');
  return (
    <Janela
      titulo="O modo desta certidão"
      botao="Salvar"
      pronto={!!modo && modo !== c.modo}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.modo(c.id, { versao: c.versao, modo: modo as Modo }),
          (r) => {
            toast.success('Modo mudado.');
            aoMudar(r.certidao);
          },
        )
      }
    >
      <Escolhas<Modo>
        legenda={`A ${noMeio(c.nome)} da ${c.loja ?? 'empresa'}`}
        opcoes={[
          { v: 'sempre', rotulo: 'Sempre em dia: o Regem avisa antes do último dia seguro' },
          { v: 'pedir', rotulo: 'Só quando pedirem: fica guardada a última, sem aviso' },
        ]}
        valor={modo}
        aoMudar={setModo}
      />
    </Janela>
  );
}

export function LiberarAoGerente({ c, aoFechar, aoMudar }: PropsDoDialogo) {
  const envio = useEnvio(() => aoMudar(null));
  const tirar = !!c.liberadaEm;
  const quem = c.loja ? `Quem é gerente da ${c.loja}` : 'Quem é gerente de qualquer loja da empresa';
  return (
    <Janela
      titulo={tirar ? 'Tirar do gerente?' : 'Liberar ao gerente?'}
      botao={tirar ? 'Tirar' : 'Liberar'}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.liberar(c.id, { versao: c.versao, liberar: !tirar }),
          (r) => {
            toast.success(tirar ? 'Tirada do gerente.' : 'Liberada ao gerente.');
            aoMudar(r.certidao);
          },
        )
      }
    >
      <p>
        {tirar
          ? `${quem} deixa de ver esta certidão. As aberturas que já houve continuam anotadas.`
          : `${quem} passa a ver esta certidão e a abrir o PDF. Cada abertura fica anotada. As outras certidões, as caixas e o Diário continuam só com você.`}
      </p>
    </Janela>
  );
}

/** "Não saiu": o dia e o que o órgão ou o contador disse. O Regem não adivinha a causa. */
export function NaoSaiu({
  c,
  lojas,
  dia: doArquivo,
  motivo: lido,
  aoFechar,
  aoMudar,
}: Omit<PropsDoDialogo, 'c'> & {
  c: Pick<CertidaoAberta, 'id' | 'nome' | 'loja' | 'hoje'>;
  lojas: readonly { id: string; nome: string }[];
  /** O que a leitura do arquivo achou, quando a pessoa mandou a tela do órgão. */
  dia?: string | null;
  motivo?: string | null;
}) {
  const id = useId();
  const envio = useEnvio(() => aoMudar(null));
  const chave = useRef(uuid()).current;
  const [dia, setDia] = useState(doArquivo ?? c.hoje);
  const [motivo, setMotivo] = useState(lido ?? '');
  const [loja, setLoja] = useState('');
  const curto = motivo.trim().length < MOTIVO_MINIMO;
  return (
    <Janela
      titulo="A certidão não saiu"
      botao="Anotar"
      pronto={!curto && !!dia && dia <= c.hoje}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.naoSaiu(c.id, { chave, dia, motivo: motivo.trim(), unidadeId: loja || undefined }),
          (r) => {
            toast.success('Anotado: não saiu.');
            aoMudar(r.certidao);
          },
        )
      }
    >
      <p className="font-semibold">{nomeComLoja(c)}</p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-dia`}>O dia em que você tentou</Label>
        <Input id={`${id}-dia`} type="date" value={dia} max={c.hoje} onChange={(e) => setDia(e.target.value)} className="max-w-52" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-motivo`}>O que o órgão ou o contador disse</Label>
        <textarea
          id={`${id}-motivo`}
          data-foco-inicial
          rows={3}
          maxLength={500}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          aria-describedby={`${id}-dica`}
          placeholder="Por exemplo: há uma guia em aberto"
          className={AREA_DE_TEXTO}
        />
        <p id={`${id}-dica`} className={`text-xs ${texto2}`}>
          Com as palavras deles. Se a tela não disse o motivo, escreva isso: o Regem não adivinha.
        </p>
      </div>
      {!c.loja && lojas.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-loja`}>Foi uma loja que segurou? (opcional)</Label>
          <Select id={`${id}-loja`} value={loja} onChange={(e) => setLoja(e.target.value)}>
            <option value="">Não sei, ou é a empresa toda</option>
            {lojas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
    </Janela>
  );
}

export function ApagarOArquivo({ c, documento, aoFechar, aoMudar }: PropsDoDialogo & { documento: DocumentoDaCertidao }) {
  const envio = useEnvio(() => aoMudar(null));
  const outro = [...(c.documento ? [c.documento] : []), ...c.anteriores].filter((d) => d.id !== documento.id)[0];
  return (
    <Janela
      titulo="Apagar este arquivo?"
      botao="Apagar"
      perigo
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.apagarDocumento(c.id, documento.id, { versao: c.versao }),
          (r) => {
            toast.success('Arquivo apagado.');
            aoMudar(r.certidao);
          },
        )
      }
    >
      <p>
        O PDF tirado em {diaBr(documento.emitidaEm)} sai do Regem e não volta. Use quando o arquivo é o errado, ou foi guardado com a data errada.
      </p>
      <p>{outro ? `Fica valendo o tirado em ${diaBr(outro.emitidaEm)}, com a validade até ${diaBr(outro.valeAte)}.` : 'Não há outro guardado: a certidão volta a ficar sem arquivo.'}</p>
    </Janela>
  );
}

/** Quem depende: o banco ou um contrato pede as certidões valendo numa data (CG-13). `jaMarcada`: a da gaveta de onde se veio. */
export function MarcarQuemDepende({ jaMarcada, aoFechar, aoMarcar, aoReler }: { jaMarcada?: string; aoFechar: () => void; aoMarcar: () => void; aoReler: () => void }) {
  const id = useId();
  const envio = useEnvio(aoReler);
  const chave = useRef(uuid()).current;
  const [nome, setNome] = useState('');
  const [ate, setAte] = useState('');
  const [marcadas, setMarcadas] = useState<ReadonlySet<string>>(new Set(jaMarcada ? [jaMarcada] : []));
  // Todas, sem os filtros da tela, com as que ele disse que não precisa: quem depende dela a põe de volta na lista.
  const { l, carregar } = useLeitura(() => apiGoverno.certidoes(), 0, 'Não consegui ler as certidões agora.');
  const todas = l.tipo === 'ok' ? [...l.v.itens, ...l.v.naoPrecisa] : [];
  const mudar = (x: string, v: boolean) =>
    setMarcadas((antes) => {
      const agora = new Set(antes);
      if (v) agora.add(x);
      else agora.delete(x);
      return agora;
    });
  return (
    <Janela
      titulo="Quem depende das certidões"
      botao="Marcar"
      pronto={l.tipo === 'ok' && nome.trim().length >= 3 && ate >= l.v.hoje && marcadas.size > 0}
      envio={envio}
      voltarPara={jaMarcada ? undefined : 'venc-titulo'}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.marcarQuemDepende({ chave, nome: nome.trim(), ate, certidoes: todas.filter((c) => marcadas.has(c.id)).map((c) => c.id) }),
          () => {
            toast.success('Marcado. Elas ficam sempre em dia até a data, e o aviso sai mais cedo.');
            aoMarcar();
          },
        )
      }
    >
      <div className="space-y-1">
        <Label htmlFor={`${id}-nome`}>Quem pediu</Label>
        <Input id={`${id}-nome`} data-foco-inicial value={nome} maxLength={80} autoComplete="off" placeholder="Por exemplo: pedido de crédito no banco" onChange={(e) => setNome(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-ate`}>Precisam valer até</Label>
        <Input id={`${id}-ate`} type="date" value={ate} min={l.tipo === 'ok' ? l.v.hoje : undefined} onChange={(e) => setAte(e.target.value)} className="max-w-52" />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">Quais certidões</legend>
        {l.tipo === 'lendo' && <SkeletonList rows={3} />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {todas.map((c) => (
          <Marca key={c.id} id={`${id}-${c.id}`} marcada={marcadas.has(c.id)} aoMudar={(v) => mudar(c.id, v)}>
            {nomeComLoja(c)}
          </Marca>
        ))}
      </fieldset>
      {marcadas.size > 0 && <p className={texto2}>{plural(marcadas.size, 'certidão marcada', 'certidões marcadas')}.</p>}
    </Janela>
  );
}

export function NaoDependeMais({ d, aoFechar, aoTirar, aoReler }: { d: Pick<Dependencia, 'id' | 'nome' | 'versao'>; aoFechar: () => void; aoTirar: () => void; aoReler: () => void }) {
  const envio = useEnvio(aoReler);
  return (
    <Janela
      titulo="Não depende mais?"
      botao="Não depende mais"
      envio={envio}
      voltarPara="venc-titulo"
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.naoDependeMais(d.id, { versao: d.versao }),
          () => {
            toast.success('Anotado: ninguém mais depende.');
            aoTirar();
          },
        )
      }
    >
      <p>
        <b>{d.nome}</b> sai da lista, e as certidões voltam ao modo de cada uma. As que ficam &quot;só quando pedirem&quot; param de avisar.
      </p>
    </Janela>
  );
}
