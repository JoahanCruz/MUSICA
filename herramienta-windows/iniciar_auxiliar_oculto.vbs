' Inicia el Auxiliar local de Musica Tio en segundo plano sin mostrar ventana negra.
Option Explicit
Dim shell, fso, folder, scriptPath, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = folder & "\auxiliar_musica_tio.py"

' Intenta usar pythonw (sin consola) y si no existe usa python oculto
On Error Resume Next
cmd = "pythonw.exe """ & scriptPath & """"
shell.Run cmd, 0, False
If Err.Number <> 0 Then
    Err.Clear
    cmd = "python.exe """ & scriptPath & """"
    shell.Run cmd, 0, False
End If
On Error GoTo 0
