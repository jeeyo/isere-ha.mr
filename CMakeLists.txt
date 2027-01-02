# ha.mr's link compressor as an isère app: the JavaScript and dictionaries in app/, built into
# firmware for a board (or into a Linux binary).
#
#   cmake -B build                                   # Linux, QuickJS
#   cmake -B build-k64f -DISERE_BOARD=frdm-k64f -DISERE_JS_ENGINE=jerryscript
#   cmake --build build-k64f
cmake_minimum_required(VERSION 3.19)

# isère, from npm (or ISERE_PATH), and the board's toolchain
include(node_modules/@jeeyo/isere/cmake/isere_import.cmake)

project(isere_hamr C CXX ASM)

isere_init()
isere_add_app(isere_hamr APP_DIRS app)
