# CAE — análise e correlação

**Cadeia sugerida:** OpenMDAO/pyCycle (ciclo e matching), Gmsh (malha), CalculiX (FEA estrutural de referência), SU2/OpenFOAM (CFD), solver rotor-dinâmica qualificado pelo responsável técnico.

CalculiX é instalado no CI como solver estrutural open source para smoke/benchmark. Isso não o qualifica automaticamente para fluência, vida de seção quente, contato complexo ou análise de rotor; cada uso requer modelo constitutivo, propriedades dependentes de temperatura, correlação e revisão apropriados.

Domínios mínimos:
- termodinâmica 0D/1D: compressor, combustor, turbina, perdas, cooling/bleed, mapas e condições off-design;
- CFD: admissão, compressor, combustor, turbina e exaustão, com modelos de turbulência/combustão documentados;
- estrutural/térmico: tensões, deformação, gradientes, contato, fluência, fadiga de baixo/alto ciclo e vida;
- rotor-dinâmica: modos, velocidades críticas, estabilidade, mancais, selos, desbalanceamento e transientes;
- acústica/vibração, integridade de carcaça, suportes e fundação.

Cada caso deve conter: geometria hash, malha hash, versão do solver, modelo físico, propriedades e fonte, condições de contorno, resíduos, convergência, independência de malha, sensibilidade, comparação com dado experimental e incerteza. Convergência numérica isolada não prova validade física.

Solvers pagos ou não instalados devem ser identificados como dependência externa, nunca simulados por mock para obter PASS.
