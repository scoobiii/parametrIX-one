# CAD — definição geométrica e configuração

**Ferramentas de referência:** FreeCAD/OpenCASCADE, CadQuery, STEP AP242 quando suportado pelo fluxo.

- Manter modelos nativos paramétricos e exportações neutras versionadas.
- Separar envelope de instalação, interfaces de pacote, peças estruturais, dutos, suportes e componentes rotativos.
- Registrar unidade, sistema de coordenadas, revisão, tolerâncias, datum scheme, material e origem de cada parâmetro.
- Usar PMI/GD&T e desenho controlado para dimensões funcionais; malha STL não é master CAD.
- Verificar topologia, corpos sólidos, interferências, folgas, massa/centro de gravidade e consistência STEP↔nativo.
- Não derivar dimensões de rotor/pás ou combustor por escala visual ou por LLM. Exigir fonte de projeto, cálculo e revisão.

Entregáveis: arquivos CAD nativos, STEP, desenhos, BOM, relatório de geometria, configuração e hashes. Gate G3 bloqueia dimensões críticas ausentes.
