' Inicia el Auxiliar local de Musica Tio en segundo plano sin mostrar ventana negra.
Option Explicit
Dim shell, fso, folder, scriptPath, candidates, c, launched
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = folder & "\auxiliar_musica_tio.py"

candidates = Array("pythonw.exe", "pyw.exe", "python.exe", "py.exe")
launched = False

For Each c In candidates
    If Not launched Then
        On Error Resume Next
        Err.Clear
        shell.Run c & " """ & scriptPath & """", 0, False
        If Err.Number = 0 Then
            launched = True
        End If
        On Error GoTo 0
    End If
Next
