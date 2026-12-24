' Inicia el Auxiliar local de Junior Sound en segundo plano sin mostrar ventana negra.
Option Explicit
Dim shell, fso, folder, scriptPath, portablePyw, portablePy, candidates, c, launched
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = folder & "\auxiliar_musica_tio.py"
launched = False

portablePyw = folder & "\portable\python\pythonw.exe"
portablePy = folder & "\portable\python\python.exe"

If fso.FileExists(portablePyw) Then
    shell.Run """" & portablePyw & """ """ & scriptPath & """", 0, False
    launched = True
ElseIf fso.FileExists(portablePy) Then
    shell.Run """" & portablePy & """ """ & scriptPath & """", 0, False
    launched = True
End If

If Not launched Then
    candidates = Array("pythonw.exe", "pyw.exe", "python.exe", "py.exe")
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
End If
