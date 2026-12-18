'use client';

import { brl, mascaraReais, MEIO_ICONE, MEIO_ROTULO, reais, temPublico, temUber, UBER_ROTULO } from '@/lib/vagas-ficha';
import { doMapa, Escolhas, Grupo, Texto } from './campos';
import type { PropsEtapa } from './tipos';

// Etapa 6 — Onde mora e como chega. CI-14 (frente 1 da contratação): do endereço, SÓ o bairro — sem CEP, rua, número nem
// cidade (o endereço chega na admissão, pelo link seguro). Transporte: vários de uma vez; Uber pede o motivo; o VALOR da
// condução (ida e volta) é o candidato que informa — o sistema não calcula (dono, 10/11/2026). Só informação: não é critério.
const SUBS: Record<string, string> = { publico: 'Preciso de condução', uber: 'Uber, 99 ou parecido', pe: 'Moro perto', bike: 'Vou pedalando', proprio: 'Tenho o meu' };

export function EtapaEndereco({ f, muda, erros }: PropsEtapa) {
  const total = reais(f.valor_ida) + reais(f.valor_volta);
  return (
    <>
      <Grupo campo="bairro" erros={erros}>
        <Texto id="vg-bairro" rotulo="Bairro onde você mora" auto="off" max={80} valor={f.bairro} aoMudar={(v) => muda('bairro', v)} placeholder="Ex.: Centro" />
        <p className="vg-dica">Só o bairro. O endereço completo e o CEP, só na admissão.</p>
      </Grupo>
      <Grupo campo="meio" erros={erros}>
        <span className="vg-perg">Como você viria para o trabalho?</span>
        <p className="vg-dica" style={{ margin: '-4px 0 10px' }}>
          Pode marcar mais de um (ex.: ônibus na ida e Uber na volta).
        </p>
        <Escolhas
          rotulo="Como viria para o trabalho"
          tipo="opcao"
          multi
          opcoes={Object.keys(MEIO_ROTULO).map((v) => ({ v, icone: MEIO_ICONE[v], rotulo: MEIO_ROTULO[v], sub: SUBS[v] }))}
          valor={f.meio}
          aoMudar={(v) => muda('meio', v)}
        />
      </Grupo>
      {temPublico(f) && (
        <Grupo campo="conducoes" erros={erros}>
          <span className="vg-perg">Quantas conduções você pega para vir?</span>
          <Escolhas
            rotulo="Quantas conduções"
            opcoes={[
              { v: '1', rotulo: '1' },
              { v: '2', rotulo: '2' },
              { v: '3', rotulo: '3' },
              { v: '4', rotulo: '4 ou mais' },
            ]}
            valor={f.conducoes}
            aoMudar={(v) => muda('conducoes', v)}
          />
        </Grupo>
      )}
      {temUber(f) && (
        <Grupo campo="uber_motivo" erros={erros}>
          <span className="vg-perg">Por que você usaria Uber?</span>
          <Escolhas rotulo="Motivo do Uber" opcoes={doMapa(UBER_ROTULO)} valor={f.uber_motivo} aoMudar={(v) => muda('uber_motivo', v)} />
          <Texto
            id="vg-uber-obs"
            classeRotulo="vg-perg-p"
            rotulo="Conte mais"
            opcional={f.uber_motivo !== 'outro'}
            area
            max={200}
            valor={f.uber_obs}
            aoMudar={(v) => muda('uber_obs', v)}
            placeholder="Ex.: na minha rua não passa ônibus depois das 23h"
          />
        </Grupo>
      )}
      {(temPublico(f) || temUber(f)) && (
        <Grupo campo="valor" erros={erros}>
          <span className="vg-perg">Quanto você gasta de condução?</span>
          <p className="vg-dica" style={{ margin: '-4px 0 10px' }}>
            Some tudo o que você paga no caminho — passagens e, se usar, o Uber.
          </p>
          <div className="vg-duo">
            <div>
              <Texto id="vg-ida" classeRotulo="vg-perg-p" rotulo="Ida (R$)" modo="numeric" valor={f.valor_ida} aoMudar={(v) => muda('valor_ida', mascaraReais(v))} placeholder="0,00" />
            </div>
            <div>
              <Texto id="vg-volta" classeRotulo="vg-perg-p" rotulo="Volta (R$)" modo="numeric" valor={f.valor_volta} aoMudar={(v) => muda('valor_volta', mascaraReais(v))} placeholder="0,00" />
            </div>
          </div>
          {total > 0 && (
            <p className="vg-dica" aria-live="polite">
              Total por dia de trabalho: {brl(total)}
            </p>
          )}
        </Grupo>
      )}
      <p className="vg-dica">🔒 O bairro e o transporte servem só para a loja saber como você chega. Não são critério para a vaga.</p>
    </>
  );
}
