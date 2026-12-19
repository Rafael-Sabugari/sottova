"""Ponto de entrada do executável do servidor (PyInstaller): o app leva o servidor
embutido e não precisa de Python nem de uv na máquina do usuário."""

from meetpilot_server.main import run

if __name__ == "__main__":
    run()
